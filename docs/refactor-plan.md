# Refactor plan

Written 2026-12-21. The goal is to support three things that the old code couldn't do: polls taken directly from
pollsters, regional results, and other countries. `/v1/` has to keep working the whole time, since pollsteraudit.ca
reads it.

**Every phase is done.** Two things are built but turned off or empty, since they need a decision first: using the numbers
from Nanos, and regional results. See [what's next](#whats-next).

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
    pollsters/nanos.js  one file per pollster
  compare.js            compares the reports of a pollster with Wikipedia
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

`merge.js` does all of this. It only gets polls from Wikipedia for as long as Nanos has `compareOnly` turned on.

### Comparing reports

`compareOnly` sources never change the api, and their numbers are never saved. `compare.js` looks for the same poll on Wikipedia, and Discord gets a message
if any number isn't exactly the same. It doesn't use the 0.5 points from merging, since that would hide small mistakes.

- **`_saved/compared/` never has the numbers in it**, even with `compareOnly` turned off. The `api` branch is public and the reports are copyrighted. It only
  has the link, a hash of what Wikipedia has, and which parties are different.
- **A report is only downloaded once**, unless Wikipedia or the parser changes. At most 5 are downloaded per update, so
  the first 11 updates catch up with the older ones.
- **Problems are sent again if Discord was down**, since they stay in the file until they're fixed.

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
/v2/ca/federal-46/regions/qc.json
```

Each file in `/v2/` only has results for a single region, so a Quebec subsample can't end up in the national series.
`raw` and `position` aren't published there.

`publish/v1.js` creates the old files from the same poll objects, including the `2026` key and the column order.

## Phases

1. **Saved pages as tests.** Done. `test/pages/` has a trimmed copy of each page, and `test/expected/` has their output.
2. **IDs and countries.** Done. The config is in `config/ca/`, and gets checked before every update.
3. **Split the steps.** Done. `/v1/` is exactly the same as before.
4. **First pollster.** Done. Nanos is being compared, and its numbers can be used by turning off `compareOnly`.
5. **`/v2/` and regions.** Done. `/v2/` publishes regional results as soon as a source has them, but none do yet.
6. **Second country.** Done. Ireland has 306 polls, for the elections in 2020, 2024, and the next one.

## Adding a country

Add a folder to `config/`, then run `npm run save-pages -- {election id}` and `UPDATE_EXPECTED=1 npm test`. Ireland needed a
few changes to the parser, which are now options for every table:

- `names` is for columns that aren't called what we expect. Ireland's pages write the same party as `PBP–S` and `S–PBP`.
- `hasClient` is for tables with the pollster and its client in one column, such as `Red C/Business Post`.

Check that the dates are the last day of polling. The pages for 2011 and 2016 in Ireland aren't used because of that.
The exit poll in 2011 has the day after the election, so those are probably the days that they were published.

If a page fails before it was ever saved, the whole update stops. So try a new country with `npm start` before merging it.

## What's next

**Regional results.** The weekly reports from Nanos only have a few charts by region. Their posts link to the full tables
on SharePoint, which I haven't opened. Nanos also sells a data portal with regional numbers, so ask them before
republishing any of this.

**Using the numbers from Nanos.** Set `compareOnly` to `false` in `config/ca/sources.json`. With the reports until December
11th 2026 that changes exactly the 9 polls below, and nothing else in `/v1/`. It makes their numbers public, so ask
them first, and run the comparison for a few weeks.

### Nanos compared with Wikipedia

On December 21st 2026, 42 of the 51 national reports matched exactly. These didn't:

| Poll | What Wikipedia should change |
| --- | --- |
| 2026-12-11 | GPC and PPC are swapped |
| 2026-12-04 | Margin of error |
| 2026-11-27 | Margin of error, PPC |
| 2026-11-06 | Sample size |
| 2026-10-30 | NDP. The report itself has GPC and PPC swapped between its text and its chart |
| 2026-10-23 | GPC and PPC are swapped |
| 2026-10-16 | PPC |
| 2026-03-13 | LPC |
| 2026-02-27 | BQ and GPC are swapped |

Only reports that a post on nanos.co links to are used. For most of 2025 the posts don't link to one.

## Decisions for you

- **Can we republish regional tables?** Wikipedia's content has a clear license. The reports from Nanos say that they're
  copyrighted.
- **Should `/v1/` ever go away?** I'd keep it, since it's a small file. Other people may be using it.

## Smaller things that are left

- 128 polls still have no source in `/v2/`. Wikipedia either has no reference for them, or one without a title that we
  can read.
- The 2006 poll from Strategic Counsel on January 10th has a margin of error of 1500. That's a mistake on Wikipedia,
  the sample size is in the wrong column. It should be fixed there.
- The Irish poll from Millward Brown on February 14th 2018 adds up to 106%. Wikipedia has the same numbers.
- The Nanos poll from June 12th 2026 links to an article on abacusdata.ca. That comes from Wikipedia, so check it there.
- `28-29` for the PCs in October 1972 is published as `28`.
- `2026` only has a pre-campaign period. The campaign has to be added to the config when the election is called.
- `country` is `null` for Complan, Comquest, crt telephone interviewing systems, Delphi Polling, GPC P.A., and Pluriel
  Research.
- `npm audit` still reports 8 issues that all come from cheerio, which has no fixed version yet. We only parse pages
  from Wikipedia, so the risk is low.
