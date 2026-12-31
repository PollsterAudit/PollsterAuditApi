import test from "node:test";
import assert from "node:assert/strict";
import { getSchemaErrors as getErrors, schemaNames } from "../src/schemas.js";

function assertValid(name, data) {
    assert.deepEqual(getErrors(name, data), []);
}

// Applies the change to a copy, and makes sure that the schema rejects it
function assertInvalid(name, data, change) {
    const copy = structuredClone(data);
    change(copy);
    assert.notDeepEqual(getErrors(name, copy), [], `${name} should reject: ${change}`);
}

const page = "https://en.wikipedia.org/wiki/Opinion_polling_for_the_46th_Canadian_federal_election";

const wikipediaSource = {
    type: "wikipedia",
    url: page,
    retrieved: "2026-12-19",
    position: 12,
    citation: { url: "https://nanos.co/é.pdf", date: "2026-12", sourceExt: { "rft.pub": "Nanos" } },
    raw: { pollster: "Nanos Research", method: "Telephone (rolling)" }
};

// A rolling poll with regional results, that's both on Wikipedia and the pollster's website
const question = {
    topic: "preferred-pm", subject: null, text: "Who would you prefer for Prime Minister?", unit: "percent", multiple: false,
    answers: [{ name: "Carney", party: "ca-lpc", net: false }, { name: "Unsure", party: null, net: false }],
    groups: [
        { type: "all", name: "Total", region: null, sample: 1043, weighted: 1043, values: [60.5, 39.5] },
        { type: "region", name: "Quebec", region: "ca-qc", sample: null, weighted: null, values: [65, null] }
    ]
};
const poll = {
    id: "ca-federal-46/nanos/2026-12-18/1",
    election: "ca-federal-46",
    period: "pre-campaign_period",
    pollster: "nanos",
    dates: { start: "2026-11-21", end: "2026-12-18", precision: "day" },
    methods: ["telephone"],
    rolling: { new: 1, of: 4 },
    results: [
        { region: "ca", sample: 1000, marginOfError: 3.1, parties: { "ca-lpc": 41.2, "ca-cpc": 35 }, others: 0.9 },
        { region: "ca-qc", sample: 240, marginOfError: 6.3, parties: { "ca-lpc": 44, "ca-bq": 27.1 }, others: null }
    ],
    sources: [{ type: "pollster", url: "https://nanos.co/poll.pdf", retrieved: "2026-12-19" }, wikipediaSource]
};

// The least that Wikipedia can have about a poll
const unknownPoll = {
    ...poll,
    id: "ca-federal-46/unknown-new-pollster/2026-12-01/1",
    pollster: null,
    dates: { start: null, end: "2026-12-01", precision: "month" },
    methods: null,
    rolling: { new: null, of: null },
    results: [{ region: "ca", sample: null, marginOfError: null, parties: { "ca-lpc": 40, "ca-ppc": null }, others: null }],
    sources: [{ ...wikipediaSource, citation: null, raw: { pollster: "New Pollster", method: null } }]
};

test("every schema compiles", () => {
    assert.ok(schemaNames.length > 0);
    schemaNames.forEach(name => getErrors(name, {}));
});

test("polls", () => {
    assertValid("data/poll", poll);
    assertValid("data/poll", unknownPoll);

    assertInvalid("data/poll", poll, poll => poll.date = "2026-12-18");
    assertInvalid("data/poll", poll, poll => delete poll.rolling);
    assertInvalid("data/poll", poll, poll => poll.pollster = null); // The id has to use unknown-
    assertInvalid("data/poll", unknownPoll, poll => poll.pollster = "nanos");
    assertInvalid("data/poll", unknownPoll, poll => poll.sources = [{ type: "pollster", url: page, retrieved: "2026-12-19" }]);
    assertInvalid("data/poll", poll, poll => poll.id = "ca-federal-46/nanos/2026-12-18");
    assertInvalid("data/poll", poll, poll => poll.dates.end = "2026-12-32");
    assertInvalid("data/poll", poll, poll => poll.dates.precision = "month"); // Has to be the first day
    assertInvalid("data/poll", poll, poll => poll.methods = ["Telephone"]);
    assertInvalid("data/poll", poll, poll => poll.methods = []);
    assertInvalid("data/poll", poll, poll => poll.rolling = { new: 1, of: null });
    assertInvalid("data/poll", poll, poll => poll.rolling = { new: 0, of: 4 });
    assertInvalid("data/poll", poll, poll => poll.results = []);
    assertInvalid("data/poll", poll, poll => poll.results[0].parties = { LPC: 41.2 });
    assertInvalid("data/poll", poll, poll => poll.results[0].parties["ca-lpc"] = 412);
    assertInvalid("data/poll", poll, poll => poll.results[0].sample = 3.1);
    assertInvalid("data/poll", poll, poll => delete poll.sources[1].raw);
    assertInvalid("data/poll", poll, poll => poll.sources[1].citation.url = "/wiki/Toronto_Star");
    assertInvalid("data/poll", poll, poll => poll.sources[0].type = "newspaper");

    // Only some polls have these
    const withQuestions = { ...poll, questions: [question] };
    assertValid("data/poll", withQuestions);
    assertInvalid("data/poll", withQuestions, ({ questions }) => questions[0].topic = "weather");
    assertInvalid("data/poll", withQuestions, ({ questions }) => questions[0].unit = "people");
    assertInvalid("data/poll", withQuestions, ({ questions }) => questions[0].answers[0].party = "LPC");
    assertInvalid("data/poll", withQuestions, ({ questions }) => delete questions[0].answers[0].net);
    assertInvalid("data/poll", withQuestions, ({ questions }) => questions[0].groups[1].type = "city");
    assertInvalid("data/poll", withQuestions, ({ questions }) => questions[0].groups[1].values[0] = 101);
    assertInvalid("data/poll", withQuestions, ({ questions }) => questions[0].groups = []);
});

test("mistakes on Wikipedia that are known to happen don't block an update", () => {
    const mistakes = structuredClone(poll);
    mistakes.results[0].marginOfError = 1500;
    mistakes.sources[1].citation.date = "Winter 2026";
    mistakes.rolling = { new: 0.3, of: 1 };
    assertValid("data/poll", mistakes);
});

test("saved polls", () => {
    const saved = {
        source: "wikipedia", url: page, election: "ca-federal-46",
        configHash: "a".repeat(64), parserVersion: 1, polls: [poll, unknownPoll]
    };
    assertValid("data/saved-polls", saved);
    assertInvalid("data/saved-polls", saved, saved => saved.configHash = "abc");
    assertInvalid("data/saved-polls", saved, saved => delete saved.polls[1].election);
});

test("sent alerts", () => {
    assertValid("data/alerts", []);
    assertValid("data/alerts", ["pollster:new pollster", "source:ca-federal-46/wikipedia"]);
    assertInvalid("data/alerts", ["pollster:new pollster"], alerts => alerts.push("new pollster"));
});

const country = {
    id: "ca",
    name: "Canada",
    languages: ["en", "fr"],
    associations: [{ id: "cric", name: "Canadian Research Insights Council", website: "https://www.canadianresearchinsightscouncil.ca/" }],
    regions: [
        { id: "ca-nb", name: "New Brunswick" },
        { id: "ca-ns", name: "Nova Scotia" },
        { id: "ca-atlantic", name: "Atlantic Canada", includes: ["ca-nb", "ca-ns"] }
    ]
};
const party = {
    id: "ca-lpc", name: "Liberal Party of Canada", abbreviations: ["LPC", "PLC"], founded: "1867-07-01", color: "#D71B1E"
};
const pollster = {
    id: "nanos", name: "Nanos", active: true, country: "ca", associations: ["cric"],
    possibleBias: [{ citation: page, description: "An example", party: "ca-lpc", relation: "positive" }]
};

test("config", () => {
    assertValid("config/country", { $schema: "../../schema/config/country.schema.json", ...country });
    assertInvalid("config/country", country, country => country.regions[2].includes = ["ca-nb"]);
    assertInvalid("config/country", country, country => country.id = "CA");

    const parties = { parties: [party] };
    assertValid("config/parties", parties);
    assertInvalid("config/parties", parties, ({ parties }) => parties[0].colour = "#FFF");
    assertInvalid("config/parties", parties, ({ parties }) => parties[0].color = "#D71B1");
    assertInvalid("config/parties", parties, ({ parties }) => delete parties[0].id);

    const pollsters = { pollsters: [pollster] };
    assertValid("config/pollsters", pollsters);
    assertInvalid("config/pollsters", pollsters, ({ pollsters }) => pollsters[0].id = "unknown-nanos");
    assertInvalid("config/pollsters", pollsters, ({ pollsters }) => delete pollsters[0].possibleBias[0].relation);

    const elections = {
        elections: [{
            id: "ca-federal-46", name: "46th Canadian federal election", region: "ca", date: null, v1Year: 2026,
            periods: [{ id: "pre-campaign_period", name: "Pre-campaign period", to: "2029-09-01" }]
        }]
    };
    assertValid("config/elections", elections);
    assertInvalid("config/elections", elections, ({ elections }) => elections[0].id = "ca-federal");
    assertInvalid("config/elections", elections, ({ elections }) => delete elections[0].date);

    const sources = {
        sources: {
            wikipedia: [{
                url: page, election: "ca-federal-46", locked: true, tables: [{
                    section: "Polls", period: "pre-campaign_period",
                    headings: ["PollingFirm", "Date", "Citation", "ca-lpc", "Others", "MarginOfError"]
                }]
            }],
            pollsters: [{ pollster: "nanos", url: "https://nanos.co/", election: "ca-federal-46", compareOnly: true }]
        }
    };
    assertValid("config/sources", sources);
    assertInvalid("config/sources", sources, ({ sources }) => sources.wikipedia[0].tables[0].headings[4] = "Other");
    assertInvalid("config/sources", sources, ({ sources }) => sources.wikipedia[0].tables[0].headings.shift());
    assertInvalid("config/sources", sources, ({ sources }) => sources.wikipedia[0].year = 2026);
});

test("v1", () => {
    const time = Date.UTC(2026, 11, 18);
    const index = {
        2026: {
            "pre-campaign_period": {
                name: "Pre-campaign period",
                url: "https://api.pollsteraudit.ca/v1/2026/pre-campaign_period.json",
                range: [time, time]
            },
            range: [time, time]
        }
    };
    assertValid("v1/index", index);
    assertInvalid("v1/index", index, index => index.ca = index[2026]); // Would break the website
    assertInvalid("v1/index", index, index => index[2026].range = [null, time]);

    const period = {
        headings: ["PollingFirm", "Date", "Citation", "LPC", "Reform", "MarginOfError"],
        data: [["Nanos", time, "", 41.2, null, 3.1]]
    };
    assertValid("v1/period", period);
    assertInvalid("v1/period", period, period => period.headings[3] = "ca-lpc");
    assertInvalid("v1/period", period, period => period.data = []);

    const citations = { 2026: { wikipedia: { [page]: [{ url: "https://nanos.co/poll.pdf", date: null }] } } };
    assertValid("v1/citations", citations);
    assertInvalid("v1/citations", citations, citations => citations[2026].nanos = {});

    // The ids can't end up in v1
    const { id, ...v1Party } = party;
    assertValid("v1/parties", [v1Party]);
    assertInvalid("v1/parties", [v1Party], parties => parties[0].id = id);
    const v1Pollster = { name: "Nanos", active: true, canadian: true, cric: true };
    assertValid("v1/pollsters", [v1Pollster]);
    assertInvalid("v1/pollsters", [v1Pollster], pollsters => pollsters[0].id = "nanos");

});

test("v2", () => {
    const base = "https://api.pollsteraudit.ca/v2/ca/";
    const range = ["2026-12-01", "2026-12-18"];
    const index = {
        countries: [{
            ...country,
            parties: base + "parties.json",
            pollsters: base + "pollsters.json",
            elections: [{
                id: "ca-federal-46", name: "46th Canadian federal election", region: "ca", date: null,
                periods: [{ id: "pre-campaign_period", name: "Pre-campaign period" }],
                polls: { region: "ca", url: base + "federal-46/polls.json", count: 2, range },
                regions: [{ region: "ca-qc", url: base + "federal-46/regions/qc.json", count: 1, range }],
                questions: { url: base + "federal-46/questions.json", count: 1, range }
            }]
        }]
    };
    assertValid("v2/index", index);
    assertInvalid("v2/index", index, index => delete index.countries[0].elections[0].polls);
    index.countries[0].elections[0].questions = null; // Only some pollsters have them
    assertValid("v2/index", index);
    assertValid("v2/parties", { parties: [party] });
    assertValid("v2/pollsters", { pollsters: [pollster] });

    const questions = { election: poll.election, polls: [{ id: poll.id, pollster: "nanos", dates: poll.dates, questions: [question] }] };
    assertValid("v2/questions", questions);
    assertInvalid("v2/questions", questions, ({ polls }) => polls[0].questions = []);
    assertInvalid("v2/questions", questions, ({ polls }) => polls[0].sample = 1043); // In polls.json

    const { election, results, sources, ...shared } = poll;
    const { region, ...result } = results[1];
    const polls = {
        election, region, polls: [{
            ...shared, ...result, pollsterName: "Nanos",
            sources: [
                { type: "pollster", url: "https://nanos.co/poll.pdf", citation: null },
                {
                    type: "wikipedia", url: page,
                    citation: { url: null, title: "Liberals ahead", publisher: "Toronto Star", date: "2026-12-19" } // Offline
                }
            ]
        }]
    };
    assertValid("v2/polls", polls);
    assertInvalid("v2/polls", polls, ({ polls }) => polls[0].results = results); // Only a single region for each file
    assertInvalid("v2/polls", polls, ({ polls }) => polls[0].sources[1].raw = wikipediaSource.raw);
});
