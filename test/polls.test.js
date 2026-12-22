import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { mergePolls } from "../src/polls/merge.js";
import { assignIds, combinePolls } from "../src/polls/polls.js";
import { getPollErrors, validatePolls } from "../src/polls/validate.js";
import { keepRetrievedDates } from "../src/savedPolls.js";

const config = loadConfig("ca");
const parties = { "ca-lpc": 41, "ca-cpc": 35 };
const url = "https://example.com/";

function createPoll({ end = "2026-12-18", number = 1, pollster = "nanos", rolling = null, source = "wikipedia", ...result }) {
    return {
        id: `ca-federal-46/${pollster}/${end}/${number}`,
        election: "ca-federal-46",
        period: "pre-campaign_period",
        pollster,
        dates: { start: null, end, precision: "day" },
        methods: null,
        rolling,
        results: [{ region: "ca", sample: null, marginOfError: null, parties, others: null, ...result }],
        sources: [source === "pollster" ? { type: "pollster", url, retrieved: "2026-12-19" } : {
            type: "wikipedia", url, retrieved: "2026-12-19", position: 0,
            citation: null, raw: { pollster: "Nanos Research", method: null }
        }]
    };
}

const createOfficial = options => createPoll({ source: "pollster", ...options });

test("mistakes in a poll that the schema can't find", () => {
    const assertError = (change, expected) => {
        const poll = createPoll({});
        assert.deepEqual(getPollErrors(poll, config), []);
        change(poll);
        assert.match(getPollErrors(poll, config).join(), expected);
    };
    assertError(poll => poll.dates.start = "2026-12-19", /starts after it ends/);
    assertError(poll => poll.rolling = { new: 4, of: 1 }, /more new answers/);
    assertError(poll => poll.dates.end = "2026-12-17", /id for another poll/);
    assertError(poll => poll.period = "campaign_period", /unknown election or period/);
    assertError(poll => poll.results.push(poll.results[0]), /multiple results for ca/);
    assertError(poll => poll.results[0].region = "ca-xx", /unknown region/);
    assertError(poll => poll.results[0].parties = { "ca-xx": 1 }, /unknown party/);
    assertError(poll => poll.results[0].sample = 1.5, /must be integer/);
});

test("a few invalid polls are skipped, but fails if there are more", () => {
    const valid = createPoll({});
    const invalid = Array.from({ length: 6 }, (_, i) => createPoll({ number: i + 2, sample: 1.5 }));
    const result = validatePolls([valid, ...invalid.slice(0, 5)], config);
    assert.deepEqual(result.valid, [valid]);
    assert.equal(result.invalid.length, 5);
    assert.throws(() => validatePolls([valid, ...invalid], config), /6 of 7 polls are invalid/);
    assert.throws(() => validatePolls([], config), /0 of 0/);
    assert.equal(validatePolls([valid, valid], config).invalid.length, 1); // Same id
});

test("polls that are nearly the same get merged, using the numbers of the pollster", () => {
    const wikipedia = createPoll({ end: "2026-12-17", sample: 1000, parties: { "ca-lpc": 41.5, "ca-ppc": 2 } });
    const official = createOfficial({ marginOfError: 3.1, parties: { "ca-lpc": 41, "ca-ppc": null } });
    const { polls, conflicts } = mergePolls([wikipedia], [official]);
    assert.deepEqual(conflicts, []);
    assert.deepEqual(polls, [{
        ...official,
        results: [{ region: "ca", sample: 1000, marginOfError: 3.1, parties: { "ca-lpc": 41, "ca-ppc": 2 }, others: null }],
        sources: [...official.sources, ...wikipedia.sources]
    }]);
});

test("how much of a rolling poll is new comes from whichever one knows it", () => {
    const unknown = { new: null, of: null };
    const known = { new: 1, of: 3 };
    const getRolling = (wikipedia, official) => mergePolls([createPoll({ rolling: wikipedia })], [createOfficial({ rolling: official })]).polls[0].rolling;
    assert.deepEqual([getRolling(known, unknown), getRolling(unknown, known), getRolling(null, unknown), getRolling(known, null)],
        [known, known, unknown, known]);
});

test("polls that aren't the same are kept", () => {
    const official = createOfficial({});
    const others = [
        createPoll({ pollster: "leger" }),
        createPoll({ end: "2026-12-15" }), // More than 2 days
        createPoll({ end: "2026-12-17", parties: { ...parties, "ca-lpc": 41.6 } }) // Other numbers and another day
    ];
    for (const other of others) {
        assert.equal(mergePolls([other], [official]).polls.length, 2, other.id);
    }
    // The next release of a rolling poll can have the same numbers
    const rolling = { new: 1, of: 4 };
    assert.equal(mergePolls([createPoll({ end: "2026-12-17", rolling })], [createOfficial({ rolling })]).polls.length, 2);
    // Two days in a row can also be nearly the same. The report is for the one on the same day, even if that has other numbers
    const days = [createPoll({ parties: { ...parties, "ca-lpc": 39 } }), createPoll({ end: "2026-12-17" })];
    assert.deepEqual(mergePolls(days, [official]).polls.map(poll => [poll.dates.end, poll.sources.length]), [["2026-12-18", 2], ["2026-12-17", 1]]);
    // Never from the same source
    assert.equal(mergePolls([createPoll({ number: 2 }), createPoll({})], []).polls.length, 2);
});

test("other numbers on the same day are a conflict", () => {
    const wikipedia = createPoll({ parties: { ...parties, "ca-lpc": 14 } });
    const official = createOfficial({});
    const { polls, conflicts } = mergePolls([wikipedia], [official]);
    assert.equal(polls.length, 1);
    assert.equal(polls[0].results[0].parties["ca-lpc"], 41);
    assert.deepEqual(conflicts, [[official, wikipedia, [{ region: "ca", party: "ca-lpc", values: [41, 14] }]]]);
    // There's no way to know which one it is when there are two of them
    assert.equal(mergePolls([{ ...wikipedia, id: wikipedia.id.replace("/1", "/2") }, wikipedia], [official]).conflicts.length, 0);
});

test("polls that wikipedia doesn't have are added by date, without using the same id twice", () => {
    const wikipedia = [
        createPoll({ end: "2026-12-20", parties: { ...parties, "ca-lpc": 45 } }),
        createPoll({ parties: { ...parties, "ca-lpc": 20 }, number: 2 }),
        createPoll({ parties: { ...parties, "ca-lpc": 30 } }),
        createPoll({ end: "2026-12-01" })
    ];
    const { polls } = mergePolls(wikipedia, [createOfficial({})]);
    assert.deepEqual(polls.map(poll => [poll.id.replace(/.*nanos\//, ""), poll.sources[0].type]), [
        ["2026-12-20/1", "wikipedia"], ["2026-12-18/1", "pollster"], ["2026-12-18/2", "wikipedia"],
        ["2026-12-18/3", "wikipedia"], ["2026-12-01/1", "wikipedia"]
    ]);
});

test("ids count from the oldest poll", () => {
    const polls = [1, 2].map(sample => ({ ...createPoll({ sample }), id: undefined }));
    assert.deepEqual(assignIds(polls.map(({ id, ...poll }) => poll)).map(poll => [poll.id.at(-1), poll.results[0].sample]),
        [["2", 1], ["1", 2]]);
});

test("the retrieved date only changes when the poll does", () => {
    const saved = createPoll({});
    const update = change => {
        const poll = structuredClone(saved);
        poll.sources[0].retrieved = "2026-12-25";
        change(poll);
        return keepRetrievedDates([poll], [saved])[0].sources[0].retrieved;
    };
    assert.equal(update(() => {}), "2026-12-19");
    assert.equal(update(poll => poll.sources[0].position = 1), "2026-12-19"); // Another poll got added
    assert.equal(update(poll => poll.results[0].sample = 1000), "2026-12-25");
    assert.equal(update(poll => poll.sources[0].citation = { url, date: null }), "2026-12-25");
});

test("regional results are added to the national poll that they're from", () => {
    const cite = (poll, name) => ({ ...poll, sources: [{ ...poll.sources[0], citation: { url: url + name, date: null } }] });
    const national = cite(createPoll({}), "a");
    const createRegional = (region, name, options) => cite(createPoll({ region, ...options }), name);
    const quebec = createRegional("ca-qc", "a", { number: "r1" });
    const others = [
        createRegional("ca-on", "b", { number: "r2" }), // Another citation
        createRegional("ca-on", "a", { end: "2026-12-17", number: "r1" }), // Another day
        createRegional("ca-qc", "a", { number: "r3" }), // Already has a result for Quebec
        createPoll({ region: "ca-on", number: "r4" }) // No citation, so it could be any poll
    ];
    const [combined, ...rest] = combinePolls([national], [quebec, ...others]);
    assert.deepEqual(combined, { ...national, results: [...national.results, ...quebec.results] });
    assert.deepEqual(rest, others);
    // Could be from either of these
    const second = cite(createPoll({ number: 2 }), "a");
    assert.deepEqual(combinePolls([second, national], [quebec]), [second, national, quebec]);
    [combined, ...rest].forEach(poll => assert.deepEqual(getPollErrors(poll, config), []));
});

test("national polls are never merged with regional ones", () => {
    const regional = createPoll({ region: "ca-qc", number: "r1" });
    const official = createOfficial({});
    assert.deepEqual(mergePolls([regional], [official]).polls, [official, regional]);
});
