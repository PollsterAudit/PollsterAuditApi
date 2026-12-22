import test from "node:test";
import assert from "node:assert/strict";
import { WikipediaRegionsSource } from "../src/sources/wikipediaRegions.js";

const config = {
    elections: [{ id: "ca-federal-35", region: "ca", periods: [{ id: "all" }] }],
    parties: [{ id: "ca-lpc", abbreviations: ["LPC"] }],
    pollsters: [{ id: "gallup", name: "Gallup" }]
};
const headings = ["PollingFirm", "Date", "Citation", "ca-lpc", "SampleSize"];
const toRow = cells => `<tr>${cells.map(cell => `<td>${cell}</td>`).join("")}</tr>`;
const createRow = (lpc, link = "a", date = "October 20, 1993") =>
    toRow(["Gallup", date, `<a href="https://example.com/${link}">PDF</a>`, lpc, "500"]);
const createTable = (...rows) =>
    `<table>${toRow(["Polling firm", "Last day of survey", "Source", "LPC", "Sample"])}${rows.join("")}</table>`;

function parse(html, ...tables) {
    const source = {
        url: "https://en.wikipedia.org/wiki/Polls", election: "ca-federal-35",
        tables: tables.map(table => ({ headings, ...table }))
    };
    return new WikipediaRegionsSource().parse(html, source, config);
}

const getResults = polls => polls.map(({ id, results }) => [id.substring(id.indexOf("/") + 1),
    Object.fromEntries(results.map(({ region, parties }) => [region, parties["ca-lpc"]]))]);

test("the same poll in multiple tables has a result for each region", () => {
    const html = "<h3>Quebec</h3>" + createTable(createRow(40), createRow(41, "b"), createRow(42, "c", "October 1, 1993")) +
        "<h3>Ontario</h3>" + createTable(createRow(50), createRow(51, "d"), createRow(52, "a", "October 2, 1993"));
    const polls = parse(html, { region: "ca-qc", section: "Quebec" }, { region: "ca-on", section: "Ontario" });
    // From newest to oldest. Another citation or day means that it's another poll
    assert.deepEqual(getResults(polls), [
        ["gallup/1993-10-20/r3", { "ca-qc": 40, "ca-on": 50 }],
        ["gallup/1993-10-20/r2", { "ca-qc": 41 }],
        ["gallup/1993-10-20/r1", { "ca-on": 51 }],
        ["gallup/1993-10-02/r1", { "ca-on": 52 }],
        ["gallup/1993-10-01/r1", { "ca-qc": 42 }]
    ]);
});

test("a missing table never uses the one from the next region", () => {
    const html = "<h3>Saskatchewan</h3><p>None</p><h3>Alberta</h3>" + createTable(createRow(20));
    assert.throws(() => parse(html, { region: "ca-sk", section: "Saskatchewan" }), /table after the header: Saskatchewan/);
    assert.equal(parse(html, { region: "ca-ab", section: "Alberta" }).length, 1);
});

test("sections with the same name, and multiple tables in a section", () => {
    const html = "<h2>National polls</h2><h3>Campaign period</h3>" + createTable(createRow(1)) +
        "<h2>In Québec</h2><h3>Campaign period</h3>" + createTable(createRow(2)) + createTable(createRow(3));
    const section = { region: "ca-qc", section: "Campaign period", within: "In Québec" };
    assert.deepEqual(getResults(parse(html, section))[0][1], { "ca-qc": 2 });
    assert.deepEqual(getResults(parse(html, { ...section, table: 2 }))[0][1], { "ca-qc": 3 });
    assert.throws(() => parse(html, { ...section, table: 3 }), /Failed to find a table/);
    assert.throws(() => parse(html, { ...section, within: "In Ontario" }), /Header not found: In Ontario/);
});

test("a row above the headings is ignored, and so are the results of the election", () => {
    const html = "<h3>Ontario</h3>" + createTable(
        toRow(["Voting results", "November 21, 1988", "", "38.9", ""]), createRow(50)).replace("<table>", "<table><tr><td>center</td></tr>");
    assert.deepEqual(getResults(parse(html, { region: "ca-on", section: "Ontario" })),
        [["gallup/1993-10-20/r1", { "ca-on": 50 }]]);
});
