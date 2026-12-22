# Refactor plan

Written 2026-12-21. The goal is to support three things that the current code can't do: polls taken directly from
pollsters, regional results, and other countries. `/v1/` has to keep working the whole time, since pollsteraudit.ca
reads it.

## What's in the way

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
src/
  index.js              runs the steps
  sources/
    Source.js           fetch() and parse(), returns polls
    wikipedia.js
    pollsters/nanos.js  one file per pollster
  polls/
    validate.js
    merge.js
  publish/
    v1.js
    v2.js
    webpages.js
```

### The schemas

Every JSON file has a schema in `schema/`, including the ones that don't exist yet:

| Directory | What it's for |
| --- | --- |
| `schema/config/` | The new files in `config/{country}/` |
| `schema/data/` | A poll, and the polls that we save for each source |
| `schema/v1/` | What `/v1/` publishes. Never change these |
| `schema/v2/` | What `/v2/` will publish |
| `schema/common.schema.json` | IDs, dates, links, and results, used by all of the others |
| `schema/{parties,pollsters,sources}.schema.json` | The current config. Phase 2 deletes these |

Converting the current config and all 3,646 polls to these formats, then creating `/v1/` from the result, gives the
exact same data as the current code.

A few things changed in the config, besides adding IDs:

- **Elections have the periods.** Their dates were in `sources.json` as `manualTimes`.
- **Sources have a list of `tables`.** That replaces `chunks`, `sectionTables`, `options`, and `manualTimes`.
- **Pollsters have a `country` and `associations`.** `/v1/` gets `canadian` and `cric` from those. The country of the 12
  pollsters that aren't Canadian has to be filled in, or set to `null`.

A schema can't check everything. These need code, in phase 2 for the config and phase 3 for the polls:

- Every ID that a file refers to exists, and IDs are only used once.
- IDs start with the right country, and groups of regions don't include themselves.
- Periods of an election don't overlap, and tables without a `period` have dates to split on.
- `start` isn't after `end`, and `new` isn't more than `of`.
- The parts of a poll's ID match its election, pollster, and end date.
- A poll only has one result for each region.
- Rows in `/v1/` have as many values as there are headings, each with the right type.

Don't check the published `/v1/` files against the schemas until "Run api with cleanup" has been run on the fixed code.
The older years still have mistakes in them, such as polls without a date.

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

### Failures

Save the parsed polls for each source under `_saved/` in the `api` branch. When a source fails, use its last saved
polls and send an alert. The run only stops if there's nothing saved for that source, or if validation fails after
merging.

Saved polls include a hash of the config that the parser used and a parser version. That includes the pollster names,
otherwise adding a pollster wouldn't fix its older polls. Locked years are reused only while both still
match. That replaces the cleanup workflow for normal fixes.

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

Each one can be merged on its own. Phases 1 to 3 don't change `/v1/` at all, and the way to check that is comparing the
output files before and after.

1. **Saved pages as tests.** Add a trimmed copy of each Wikipedia page and its expected output to the repo. Everything
   after this depends on it.
2. **IDs and countries.** Move the config into `config/ca/`, add `elections.json`, and give parties and pollsters IDs.
   Check at startup that every reference between the files exists. The current resolver keeps working, but has to read
   `tables` and the periods from the new files. `/v1/parties.json` and `/v1/pollsters.json` leave out the new fields.
3. **Split the steps.** Move parsing out of `WikipediaResolver` so that it returns polls, then add `validate`, `merge`
   (one source, so it does nothing yet), and `publish/v1.js`. `SourceResolver` and its callbacks go away. Find columns
   using the table's header row instead of a fixed order, now that every table is checked against it. Column order
   then leaves the config, except for the order that `/v1/` publishes. Add the saved polls, hashes, and alerts for
   failing sources last, since those change what happens when something breaks.
4. **First pollster.** Start with a single one, and run it for a few weeks where it only reports differences with
   Wikipedia. Let its numbers win after that.
5. **`/v2/` and regions.** Publish regional results from that pollster. Move the website to `/v2/` when it needs them.
6. **Second country.** Choose one that has similar Wikipedia tables. If it needs changes outside of `config/` and a
   source file, phase 2 missed something.

For phase 4 I'd start with Nanos. It has 85 of the 272 polls for the current election, 83 of those link to nanos.co,
and since they're rolling polls they test the hardest part of merging. Abacus is the backup, with 42 polls and nearly
all of them on its own website. I haven't looked at how either one formats its files, so check that first.

## Decisions for you

- **Can we republish regional tables?** Wikipedia's content has a clear license. Pollster PDFs usually don't, so check
  the terms of the first pollster before phase 4.
- **Which pollster is first?** See above.
- **Should `/v1/` ever go away?** I'd keep it, since it's a small file once `publish/` exists. Other people may be
  using it.

## Smaller things that are left

- Polling methods have 30 different spellings, such as `online` and `Online`. The website has its own
  list to combine the common ones. Normalize them in phase 3, but only publish the result in `/v2/`.
- Offline sources have no citation. Their newspaper and date are on Wikipedia and could be published in `/v2/`.
- The 2006 poll from Strategic Counsel on January 10th has a margin of error of 1500. That's a mistake on Wikipedia,
  the sample size is in the wrong column. It should be fixed there.
- The Nanos poll from June 12th 2026 links to an article on abacusdata.ca. That comes from Wikipedia, so check it there.
- `28-29` for the PCs in October 1972 is published as `28`.
- `2026` only has a pre-campaign period. The campaign has to be added to the config when the election is called.
- `market opinion research` is ignored in `PollsterAlerts.js`. It's a real pollster and should be in `pollsters.json`.
- `npm audit` still reports 8 issues that all come from cheerio, which has no fixed version yet. We only parse pages
  from Wikipedia, so the risk is low.
