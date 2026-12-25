# Refactor plan

Written 2026-12-21. The goal is to support three things that the old code couldn't do: polls taken directly from
pollsters, regional results, and other countries. `/v1/` has to keep working the whole time, since pollsteraudit.ca
reads it.

**Every phase is done.** The numbers from Nanos are used since December 22nd 2026, and the ones from the other pollsters since December
23rd. See [what's next](#whats-next).

## What was in the way

This is how the code worked before the refactor.

**A second source would overwrite the first.** `WikipediaResolver` downloads, parses, writes `{year}/{period}.json`,
and fills in `context.index` in one pass. If a Nanos resolver also produced polls for 2026, whichever ran last would
win. There's no point in the code where polls exist as plain data that could be merged.

**A poll is a row, not an object.** Its meaning depends on the `headings` array next to it. There's nowhere to put a
regional result, a start date, or which source it came from.

**Years are used as ids.** `2026` is already a placeholder for an election without a date. Two countries, or Ontario
and Canada, can vote in the same year.

**Canada is assumed everywhere.** Party abbreviations are the ids (`CA` is the Canadian Alliance), pollsters have
`canadian` and `cric` fields, and the web pages have Canada written into them.

**Any failure stops the update.** That's right for a single source. With ten pollster websites, one of them will be
broken most weeks.

**Locked years never notice changes.** They're copied from the last deploy, so fixing the parser or their config does
nothing until somebody runs the cleanup workflow.

## The new design

Split the work into steps that only pass data to each other:

```
fetch -> parse -> validate -> merge -> publish
```

Only `fetch` uses the network and only `publish` writes output. Everything between them can be tested using saved pages.

```
config/
  ca/
    country.json        regions, languages, associations such as CRIC
    elections.json
    parties.json
    pollsters.json
    sources.json
  ie/                   the same files for Ireland
src/
  index.js
  update.js             runs the steps
  sources/
    Source.js           fetch() and parse(), returns polls
    wikipedia.js
    wikipediaRegions.js the tables that only have one region
    pollsters/nanos.js  one file per pollster
  compare.js            compares the reports of a pollster with Wikipedia
  checkReports.js       compares every link on Wikipedia with a shared parser, a few per update
  savedPolls.js         the polls from the last update
  alerts.js             messages to Discord
  polls/
    validate.js
    merge.js
  publish/
    v1.js
    v2.js
    webpages.js
```

### The schemas

Every JSON file has a schema in `schema/`:

| Directory | What it's for |
| --- | --- |
| `schema/config/` | The files in `config/{country}/` |
| `schema/data/` | A poll, and everything that's saved in `_saved/` |
| `schema/v1/` | What `/v1/` publishes. Never change these |
| `schema/v2/` | What `/v2/` publishes |
| `schema/common.schema.json` | IDs, dates, links, and results, used by all of the others |

A schema can't check everything. `src/config.js` and `src/polls/validate.js` check the rest:

- Every ID that a file refers to exists, and IDs are only used once.
- IDs start with the right country, and groups of regions don't include themselves.
- Periods of an election don't overlap, and tables without a `period` have dates to split on.
- `start` isn't after `end`, and `new` isn't more than `of`.
- The parts of a poll's ID match its election, pollster, and end date.
- A poll only has one result for each region.

A few invalid polls are skipped and sent to Discord. The source counts as failing if there are more than 5.

### The poll object

Every source returns this. IDs come from the config, never from the page.

```json
{
  "id": "ca-federal-46/nanos/2026-12-18/1",
  "election": "ca-federal-46",
  "period": "pre-campaign_period",
  "pollster": "nanos",
  "dates": { "start": "2026-11-21", "end": "2026-12-18", "precision": "day" },
  "methods": ["telephone"],
  "rolling": { "new": 1, "of": 4 },
  "results": [
    { "region": "ca", "sample": 1000, "marginOfError": 3.1,
      "parties": { "ca-lpc": 41.2, "ca-cpc": 35.0 }, "others": 0.9 },
    { "region": "ca-qc", "sample": 240, "marginOfError": 6.3,
      "parties": { "ca-lpc": 44.0, "ca-bq": 27.1 }, "others": null }
  ],
  "sources": [
    { "type": "pollster", "url": "https://...", "retrieved": "2026-12-19" },
    { "type": "wikipedia", "url": "https://...", "retrieved": "2026-12-19",
      "position": 12,
      "citation": { "url": "https://...", "date": "2026-12-19" },
      "raw": { "pollster": "Nanos Research", "method": "Telephone (rolling)" } }
  ]
}
```

- **The Wikipedia source keeps what `/v1/` needs.** That's the firm name and method as they were written, the citation
  details, and the position in the table. `/v1/` publishes `EKOS` and `Ekos` as different names, so it can't be
  recreated using only IDs. `period` includes special ones such as `pre-conservative` in 2004.
- **The number at the end of the ID is required.** Gallup has two polls for May 1962, and Environics has two that ended
  on March 25th 1993.
- **Unknown pollsters are still published.** Their `pollster` is `null`, `raw.pollster` has the name, and Discord gets
  an alert. That's how new pollsters work today. Their poll IDs use `unknown-` and the name, so the ID changes once the
  pollster is added to the config.
- **Regions are part of a poll.** A Quebec result inside a federal poll is a subsample, with its own size and a much
  larger margin of error. It must never end up in the national series.
- **Region and election are different things.** Quebec voters in a federal poll is a region. The Quebec general
  election is another election, `ca-qc-44`, with other parties.
- **Pollsters group provinces differently.** Some report Atlantic or Prairies, others report each province. Groups get
  their own ID and a list of the provinces inside them, and we never split a group into provinces.
- **`precision` says how exact a date is.** "August 1984" currently becomes August 1st.
- **`rolling` keeps information that we throw away.** `1,000 (1/4)` currently becomes `1000`, which hides that three
  quarters of the respondents were already in the previous poll. Many polls only say that they're rolling, so `new` and
  `of` can both be `null`.
- **`retrieved` is the day we first saw this version of the poll.** If it was the day of the last update, every poll
  would change daily and we'd be back to publishing updates without any changes.
- **A missing value is `null`.** Zero means the pollster reported zero.

### Merging

Two polls are the same when the election and pollster match, the end dates are at most 2 days apart, and every party
that both report is within 0.5 points. Rolling polls need the exact same end date, otherwise consecutive releases
would be merged. Never merge two polls from the same source.

The pollster's own numbers win, and Wikipedia fills in whatever is missing. Both stay in `sources`. If the dates match
but the numbers don't, keep the pollster's version and send it to Discord. Those are either a mistake on Wikipedia or
a bug in our parser, and both are worth seeing.

`merge.js` does all of this.

### Using the numbers from Nanos

On December 22nd 2026, Nanos said that we can use their data as long as it's from the same link as on Wikipedia. So a report
is only used while Wikipedia links to that exact file, for a poll that ended on the same day.

- **This is checked on every update for the next election.** If the link on Wikipedia changes, the numbers of that report are
  removed again. The history of the `api` branch still has them. The pages of older elections are locked, so those only change
  after the "clean" workflow, or when the config or parser changes.
- **Reports with another link are only compared**, and their numbers are never saved.
- **Reports are found using the links on Wikipedia too**, since the posts on nanos.co only go back a year.
- **The tables on SharePoint and the data portal aren't part of this**, so the next election has no regional results from Nanos.

81 of the 85 polls from Nanos use their report. Two have another link on Wikipedia, and two have a dead link. Compared with
only using Wikipedia, this changed 12 polls in `/v1/`.

### Older reports from Nanos

Every election since 2004 uses their reports too. `nanosOlder.js` reads the formats that they had between 2002 and 2025. They
were called SES Research until 2007. In a test with every report that could be downloaded, 452 of the 748 older polls use their
report, and 163 of those have regional results. 59 links didn't work, but some of those could on another day. The other polls
link to a newspaper, Twitter, or nothing, or their report isn't clear enough.

Only 4 percentages changed, and 50 polls in `/v1/`. Most of what changed is a sample size or a margin of error that Wikipedia
doesn't have, or that was only for the people who decided. `/v1/` doesn't have new columns, so some of these are only in `/v2/`.

- **Regional results come from the same table.** Most reports from 2005 to 2013 and the ones from the 2025 campaign have them.
  They're only used if every row has a number for each column.
- **The last report of a campaign isn't used**, since it has several results for the same day. Neither is anything else where
  the date, the parties, or the total isn't clear. Those keep the numbers from Wikipedia.
- **A report can be for two polls.** The tables before 2014 also have the poll before it. That one is only used if
  Wikipedia has it on that day, with the same link.
- **Wikipedia's number stays if it's more precise**, since some reports only have whole numbers.
- **At most 10 are downloaded per update**, for every older election together, and never for longer than 2 minutes. Most are on
  the Internet Archive, which refuses connections if you're too fast. If it refuses one, the others wait for the next update.
  There are 525 links, so it takes at least 53 updates to catch up. A download that fails is tried again the next day.
- **There are no messages on Discord for these.** The differences end up in `_saved/compared/` on the `api` branch.
- **The other questions are only read since March 2024**, when the current format started.

### Using the numbers from the other pollsters

On December 23rd 2026, every other pollster gave the same permission as Nanos. We can use any link on Wikipedia that's publicly accessible.
They follow the same rules as the reports from Nanos. In a test with every report that could be downloaded, 134 of their polls
used one:

| Pollster | Polls that use their report |
| --- | --- |
| Abacus Data | 39 of 42 |
| Angus Reid | 13 of 13 |
| EKOS | 11 of 12 |
| Innovative Research | 3 of 7 |
| Ipsos | 5 of 6 |
| Leger | 15 of 16 |
| Liaison | 26 of 65 |
| Mainstreet | 6 of 7 |
| Pallas | 5 of 6 |
| Pollara | 2 of 2 |
| Research Co. | 5 of 6 |
| Spark Advocacy | 2 of 4 |
| Red C | 2 of 18 |

This changed 16 polls in `/v1/`, and only 3 percentages. 52 polls have new regional results in `/v2/`. Their average
matches the national numbers within 2 points.

- **The PDFs that a report links to are used too.** On December 24th 2026, the pollsters confirmed that any file type is fine. Most of these have the
  full tables, with every question and group. Wikipedia still has to link to the report itself, and the files for subscribers are never used.
- **If a PDF can't be downloaded, the next update tries the report again.** If it doesn't exist or isn't public, only the report is used.
- **Some reports don't have a date.** Those are only used if a single poll on Wikipedia has that link, and the percentages are the same.
- **Some have their results in an image.** Those only add the sample size, the margin of error, and the other questions.
- **Polls with another date on Wikipedia keep its numbers** until that's fixed. There are 5 of those in
  [wikipedia-mistakes.md](wikipedia-mistakes.md).
- **A report that we probably read wrong isn't used.** If a percentage is more than 2 points away from Wikipedia, it keeps the numbers
  from Wikipedia, and Discord still gets a message. These parsers can find the numbers of another question. Angus Reid in
  September 2024 would have 45 for the Liberals instead of 21. This doesn't apply to Nanos, since its parsers only read one format.
- **It takes about 12 updates to catch up**, since each pollster gets at most 5 downloads per update.

### Older reports from the other pollsters

These are only used if they add something. Their percentages have to be the same as on Wikipedia, and they can only add what Wikipedia
doesn't have. The only change in `/v1/` is a more precise margin of error, for EKOS in November 2022.

| Election | Pollsters | Polls that use their report | With regions | Questions |
| --- | --- | --- | --- | --- |
| 2025 | Angus Reid, EKOS, Ipsos, Leger, Mainstreet, Research Co. | 122 | 27 | 420 |
| 2021 | Research Co. | 6 | 1 | 4 |
| 2019 | Ipsos | 16 | 2 | 8 |

I tried the same parsers on every other report too. This is how many links have the same numbers as Wikipedia:

| Pollster | 2025 | 2021 | 2019 |
| --- | --- | --- | --- |
| Abacus Data | 62 of 72 | 30 of 37 | 0 of 32 |
| Angus Reid | 19 of 26 | 8 of 15 | 2 of 6 |
| EKOS | 17 of 33 | 43 of 46 | 0 of 22 |
| Innovative Research | 8 of 17 | 7 of 19 | 0 of 12 |
| Ipsos | 19 of 24 | 1 of 2 | 22 of 26 |
| Leger | 24 of 28 | 0 of 38 | 0 of 13 |
| Liaison | 38 of 46 | | |
| Mainstreet | 39 of 53 | 0 of 13 | 0 of 11 |
| Pallas | 6 of 6 | | |
| Pollara | 5 of 8 | 0 of 1 | 0 of 1 |
| Research Co. | 10 of 11 | 6 of 8 | 3 of 3 |
| Spark Advocacy | 0 of 2 | | |

- **The others don't add anything.** They only repeat what Wikipedia has, except for 8 questions, and some of those were wrong. So it
  isn't worth downloading them.
- **The 0s have another format.** Those need their own parsers, like the older ones from Nanos. So do the older reports from EKOS,
  Ipsos, and Red C, which none of the parsers can read.
- **11 reports have PDFs that we can't use anything from**, mostly the ones from Angus Reid during the 2025 campaign.
- **They share the limit of 10 downloads per update with Nanos.** There are 209 links, so it takes about 21 more updates.

### Comparing reports

`compare.js` looks for the same poll on Wikipedia, and Discord gets a message if any number isn't exactly the same. It doesn't use the 0.5 points from merging, since that would hide small mistakes.

- **New pollsters start with `compareOnly` turned on.** Those never change the api, and their numbers are never saved. Check what
  their parser finds before turning it off.
- **`_saved/compared/` never has the numbers in it.** The `api` branch is public, and it also has the reports that we can't
  use, such as the ones with another date on Wikipedia. It only has the link, a hash of what Wikipedia has, and which parties are different.
- **A report is only downloaded once**, unless Wikipedia or the parser changes. At most 5 per pollster are downloaded per update,
  so the first 17 updates catch up with the older ones. Until then, those polls have the numbers from Wikipedia.
- **Problems are sent again if Discord was down**, since they stay in the file until they're fixed.

These pollsters have their own parser, and the next election uses the numbers from all of them.

| Pollster | What we can read |
| --- | --- |
| Nanos | Everything, using `nanos.js` |
| Abacus Data, Angus Reid, EKOS, Ipsos, Leger, Mainstreet, Pallas, Pollara, Research Co. | The results and the tables |
| Liaison | The results and the charts. 31 of its 65 polls link to a file that only has images |
| Innovative Research | The results of 3 polls. The other 4 link to files that don't exist |
| Red C | 2 of its 18 polls. The others link to newspapers |
| Spark Advocacy | The results. It never has any tables |

Most of them share `reading.js`, which finds the results in the text and leaves out anything that it isn't sure about.

### Every other poll

`general.js` reads any report or newspaper article, in English or French, without knowing its format. `checkReports.js` uses it to
compare every link on Wikipedia, for every pollster, election, and region.

- **At most 20 links are checked per update**, over all elections together, starting with the newest. There are about 3,400, so
  it takes about a week to catch up. After that, a link is only downloaded again if Wikipedia changes.
- **The result is in `_saved/checked/`**, with a status for each poll. It never has any numbers from the reports, and Discord
  doesn't get a message. It's for finding mistakes, and doesn't change `/v1/` or `/v2/`.
- **Dead links use the copy from the Internet Archive**, except for Nanos, since we can only use the links that are on Wikipedia.
- **It says `unsure` if it can't find the poll in the report.** It only says `different` if most parties match, and Wikipedia's
  number isn't next to the name of the party anywhere in the text.
- **It can still be wrong.** Check the report before changing Wikipedia. Reports that also list older polls can match the wrong one.
- **It doesn't collect the other questions.** Those only come from the parsers above.

I tried this on every link that I had downloaded. There are 4,328 of them, counting one for each region that a poll has:

| Result | Links |
| --- | --- |
| Same as Wikipedia, for every party that the report names | 1,587 |
| Different. I read these, and added the real mistakes to [wikipedia-mistakes.md](wikipedia-mistakes.md) | 52 |
| Unsure. 259 are national and 165 are regional. Often the numbers are in an image, or in a chart without names | 424 |
| Only images, or the page is gone | 90 |
| The website doesn't allow bots, or needs an account | 648 |
| Not downloaded yet, or it didn't work. Mostly copies from the Internet Archive, since that's slow | 1,527 |

I also checked how often it says `same` when it shouldn't:

- **With the numbers of another poll**, 89 out of 1,966 (5%). Close to half of those reports really do list the other poll.
- **With the two smallest parties swapped**, 250 out of 2,060 (12%). Those are articles that only name the largest parties, and
  charts that have their names somewhere else, so there's nothing in the text that shows the mistake.

On the real websites, 20 links took between 38 seconds and 2 minutes. It stops after 3 minutes, so a slow website can't hold up an
update for long. If a website gets too many requests, it's left alone until the next update.

41 of the 79 pollsters have at least one report that it matched with a poll. Those have 3,918 of the 4,601 polls. The other 38 don't
have a match so far:

| Why | Pollsters | Polls |
| --- | --- | --- |
| Wikipedia links to scans of newspapers at BAnQ, which has a bot check, or to nothing | Gallup, CROP, SOM, Sorécom, Comquest, IQOP, Sondagem, Université de Montréal, Lepage | 625 |
| Wikipedia has no link for any of their polls | Carleton, CTV, Complan, CRIC, Thompson Lightstone, crt telephone interviewing systems, Canadian Facts, CBC, GPC, JL Partners, Market Opinion Research, Multi-Réso, Oliver Quayle, Peter Regenstreif, Survation | 32 |
| There's a page, but it can't find the poll in there | Segma, Lethbridge College, Amárach | 10 |
| The results are only in an image | Kolosowski, Praxicus, Synopsis, Yorkville | 7 |
| The link is dead or didn't work | Pluriel, Delphi, Empirical Intelligence, Janet Brown | 5 |
| Needs an account | Corbett, Navigator, Panelbase | 4 |

### The other questions

Reports have a lot more than who people would vote for. Each poll can have `questions`, with every answer and the results of
every group: regions, ages, genders, incomes, education, how they voted, and anything else that's in the table.

- **They're in the `questions.json` of each election.** From Nanos, that's the most important issue, the preferred prime minister, and
  the Party Power Index, for the next election and 2025. The other pollsters have about 520 questions for the next
  election, 420 for 2025, and 12 for 2019 and 2021.
- **A question that isn't clear is left out.** Its answers have to add up to about 100%, unless people could pick more than
  one, and every column needs a name. A group can be as low as 85% if the report leaves out a small party for it. If the
  report has the size of each group, their average also has to match the total. It also has to say who or what it's about, if the
  same thing was asked about several people. The rest of the poll isn't affected. Some tables from Angus Reid are left out because
  they come with the text of the next question.
- **A `null` value means that the report doesn't have it.** It's never changed to 0. The sizes of the groups are also `null` for
  Abacus, Innovative, Liaison, Red C, Research Co., and most tables from Angus Reid.

What we don't collect:

- **Trends, and changes since the last poll.** Those are from older polls, which have their own report.
- **Two questions from Nanos.** "Accessible voters" and "Qualities of a good political leader" are repeated every week with old
  numbers. They still mention Trudeau.
- **Charts that are images, or that have numbers without their names.** That includes the issues from Nanos between June 6th
  and September 5th 2025, the reports from Abacus before March 2026, and nearly everything from Innovative Research.
- **The file for subscribers from Mainstreet.** Their pages link to it, but it isn't meant to be public.

### Failures

Save the parsed polls for each source under `_saved/` in the `api` branch. When a source fails, use its last saved
polls and send a single alert. The run only stops if there's nothing saved for that source, or if a published file
doesn't match its schema.

Saved polls include a hash of the config that the parser used and a parser version. That includes the pollster names,
otherwise adding a pollster wouldn't fix its older polls. Locked years are reused only while both still
match. That replaces the cleanup workflow for normal fixes.

The first update after merging this has nothing saved, so it downloads all 30 pages. That also corrects the mistakes in
the older years.

The folder can't be called `_data`, since GitHub Pages would load all of it while building the website.

### API versions

Freeze `/v1/` as national results for Canadian federal elections. The website loops over every key in `index.json` and
expects a year with a `range`, so a country or region added there would either break it or show up in its graphs.

New data goes in `/v2/`:

```
/v2/index.json
/v2/ca/parties.json
/v2/ca/pollsters.json
/v2/ca/federal-46/polls.json
/v2/ca/federal-46/questions.json
/v2/ca/federal-46/regions/qc.json
```

Each file in `/v2/` only has results for a single region, so a Quebec subsample can't end up in the national series.
`raw` and `position` aren't published there.

`publish/v1.js` creates the old files from the same poll objects, including the `2026` key and the column order.

## Phases

1. **Saved pages as tests.** Done. `test/pages/` has a trimmed copy of each page, and `test/expected/` has their output.
2. **IDs and countries.** Done. The config is in `config/ca/`, and gets checked before every update.
3. **Split the steps.** Done. `/v1/` is exactly the same as before.
4. **Pollsters.** Done. Their numbers are used, and compared with Wikipedia.
5. **`/v2/` and regions.** Done. Canada has 1,069 regional results from 15 elections, using the tables on Wikipedia.
6. **Second country.** Done. Ireland has 306 polls, for the elections in 2020, 2024, and the next one.

## Regional results

These come from the tables for each province on the Wikipedia pages that we already use. They're in `wikipediaRegions` within
`sources.json`, separate from the national ones, so a problem with one of these tables never holds back the national polls.

- Wikipedia doesn't say which rows are from the same poll. Rows with the same pollster, day, and citation as another poll
  are added to it. That makes 461 of the results part of a national poll. The others are polls with only regional results,
  and their number starts with `r`.
- "Prairies" on the pages from 1993 to 2004 means Manitoba and Saskatchewan, so that's `ca-sk-mb`.
- Toronto, the Greater Toronto Area, Peel, and Mississauga have a few polls too. They're left out, since they aren't provinces
  or groups of them.
- Many rows from the 1990s only have the main parties, so they add up to less than 100%.

## Adding a country

Add a folder to `config/`, then run `npm run save-pages -- {election id}` and `UPDATE_EXPECTED=1 npm test`. Ireland needed a
few changes to the parser, which are now options for every table:

- `names` is for columns that aren't called what we expect. Ireland's pages write the same party as `PBP–S` and `S–PBP`.
- `hasClient` is for tables with the pollster and its client in one column, such as `Red C/Business Post`.

Check that the dates are the last day of polling. The pages for 2011 and 2016 in Ireland aren't used because of that.
The exit poll in 2011 has the day after the election, so those are probably the days that they were published.

If a page with national polls fails before it was ever saved, the whole update stops. So try a new country with `npm start` before merging it.

## What's next

**More regional results.** The current weekly reports from Nanos only have a few charts by region. Their posts link to the full
tables on SharePoint, which I haven't opened. They also sell a data portal with regional numbers. Wikipedia
doesn't use these for its regional tables, so their permission doesn't include them.

**The other pollsters in past elections.** Most reports from before 2021 need their own parsers. The ones that we can already read don't
have anything new, so check if the others do before writing one.

**Fixing Wikipedia.** Every mistake that we know of is in [wikipedia-mistakes.md](wikipedia-mistakes.md), for one large edit.

## Decisions for you

- **Should `/v1/` ever go away?** I'd keep it, since it's a small file. Other people may be using it.

## Smaller things that are left

- 114 polls have no source in `/v2/`, and 95 of those are from 2006. I checked every one on December 23rd 2026, and the parser isn't
  missing any. Their cell is empty, or it only has text such as `PDF`, `N/A`, or `citation needed`. The only way to fix these is to
  add the source on Wikipedia. They're listed in [wikipedia-mistakes.md](wikipedia-mistakes.md#polls-without-a-source).
- `28-29` for the PCs in October 1972 is published as `28`. Anything else would be a guess, and would change `/v1/`.
- `2026` only has a pre-campaign period. The election is scheduled for October 15th 2029, but can be called earlier. Once it
  is, add the campaign to `elections.json` with its dates.
- `country` is `null` for crt telephone interviewing systems, IQOP, Multi-Réso, and Pluriel Research. I couldn't find where
  they're from.
- cheerio still asks for old versions of `parse5` and `css-what`, which `npm audit` reports. `overrides` in `package.json`
  uses the fixed ones, so remove that once cheerio does.
- `npm audit` also reports 6 high severity problems, which all come from the `domutils` that cheerio 1.2.0 uses. An override can't
  fix it, since version 4 removed functions that cheerio needs. Most of them are about pages with extremely deep nesting, which
  could make an update slow or fail. Update cheerio once there's a newer version, and don't use `npm audit fix --force`,
  since that installs cheerio 0.22.
