import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../src/config.js";
import { publishV2 } from "../src/publish/v2.js";

const config = loadConfig("ca");
const url = "https://example.com/";

function createPoll({ end, pollster = "nanos", regions = ["ca"], name = pollster }) {
    return {
        id: `ca-federal-46/${pollster ?? "unknown-new"}/${end}/1`,
        election: "ca-federal-46",
        period: "pre-campaign_period",
        pollster,
        dates: { start: null, end, precision: "day" },
        methods: ["telephone"],
        rolling: null,
        results: regions.map((region, i) =>
            ({ region, sample: 1000 - i, marginOfError: 3, parties: { "ca-lpc": 40 + i }, others: null })),
        sources: [{
            type: "wikipedia", url, retrieved: "2026-12-19", position: 0,
            citation: { url, date: null, sourceExt: { "rft.pub": "Nanos", "rft.btitle": "Weekly report" } }, raw: { pollster: name, method: "Telephone" }
        }]
    };
}

function publish(t, polls) {
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "pollster-v2-")) + "/";
    t.after(() => fs.rmSync(outputDir, { recursive: true }));
    publishV2([{ config, pollsByElection: new Map([["ca-federal-46", polls]]) }], { baseUrl: url, outputDir });
    return Object.fromEntries(fs.readdirSync(outputDir + "v2", { recursive: true }).sort()
        .filter(file => file.endsWith(".json"))
        .map(file => [file, JSON.parse(fs.readFileSync(`${outputDir}v2/${file}`, "utf8"))]));
}

test("the other questions have their own file", t => {
    const question = {
        topic: "approval", subject: "Mark Carney", text: "Do you approve?", unit: "percent", multiple: false,
        answers: [{ name: "Yes", party: null, net: false }, { name: "No", party: null, net: false }],
        groups: [{ type: "all", name: "Total", region: null, sample: 1000, weighted: null, values: [60, 40] }]
    };
    const files = publish(t, [{ ...createPoll({ end: "2026-12-04" }), questions: [question] }, createPoll({ end: "2026-12-11" })]);
    assert.deepEqual(files["ca/federal-46/questions.json"], { election: "ca-federal-46", polls: [{
        id: "ca-federal-46/nanos/2026-12-04/1", pollster: "nanos", dates: { start: null, end: "2026-12-04", precision: "day" }, questions: [question]
    }] });
    assert.ok(!JSON.stringify(files["ca/federal-46/polls.json"]).includes("questions"));
    assert.deepEqual(files["index.json"].countries[0].elections[0].questions,
        { url: url + "v2/ca/federal-46/questions.json", count: 1, range: ["2026-12-04", "2026-12-04"] });
});

test("regional results have their own files", t => {
    const files = publish(t, [
        createPoll({ end: "2026-12-04", regions: ["ca", "ca-qc"] }),
        createPoll({ end: "2026-12-11" }),
        createPoll({ end: "2026-12-05", regions: ["ca-qc"] })
    ]);
    assert.deepEqual(Object.keys(files), ["ca/federal-46/polls.json", "ca/federal-46/regions/qc.json", "ca/parties.json",
        "ca/pollsters.json", "index.json"]);
    const [country] = files["index.json"].countries;
    assert.equal(country.elections.length, 1); // The other ones don't have any polls
    assert.deepEqual(country.elections[0].polls, {
        region: "ca", url: url + "v2/ca/federal-46/polls.json", count: 2, range: ["2026-12-04", "2026-12-11"]
    });
    assert.deepEqual(country.elections[0].regions, [{
        region: "ca-qc", url: url + "v2/ca/federal-46/regions/qc.json", count: 2, range: ["2026-12-04", "2026-12-05"]
    }]);
    const getResults = file => files[file].polls.map(poll => [poll.dates.end, poll.parties["ca-lpc"]]);
    // Always from newest to oldest
    assert.deepEqual(getResults("ca/federal-46/polls.json"), [["2026-12-11", 40], ["2026-12-04", 40]]);
    assert.deepEqual(getResults("ca/federal-46/regions/qc.json"), [["2026-12-05", 40], ["2026-12-04", 41]]);
});

test("polls only have what's useful to others", t => {
    const { polls } = publish(t, [
        createPoll({ end: "2026-12-11", name: "Nanos Research" }),
        createPoll({ end: "2026-12-04", pollster: null, name: "New" })
    ])["ca/federal-46/polls.json"];
    assert.deepEqual(polls[0], {
        id: "ca-federal-46/nanos/2026-12-11/1", period: "pre-campaign_period", pollster: "nanos", pollsterName: "Nanos",
        dates: { start: null, end: "2026-12-11", precision: "day" }, methods: ["telephone"], rolling: null,
        sample: 1000, marginOfError: 3, parties: { "ca-lpc": 40 }, others: null,
        sources: [{ type: "wikipedia", url, citation: { url, title: "Weekly report", publisher: "Nanos", date: null } }]
    });
    assert.deepEqual([polls[1].pollster, polls[1].pollsterName], [null, "New"]);
});
