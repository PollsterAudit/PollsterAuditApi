import test from "node:test";
import assert from "node:assert/strict";
import { WikipediaSource } from "../src/sources/wikipedia.js";

const config = {
    elections: [{
        id: "ca-federal-42", region: "ca", periods: [
            { id: "campaign_period", from: "2015-08-04" },
            { id: "pre-campaign_period", to: "2015-08-03" }
        ]
    }],
    parties: [{ id: "ca-lpc", abbreviations: ["LPC", "PLC"] }, { id: "ca-cpc", abbreviations: ["CPC", "PCC"] }],
    pollsters: [{ id: "nanos", name: "Nanos", alternatives: ["Nanos Research"] }, { id: "gallup", name: "Gallup" }]
};
const headings = ["PollingFirm", "Date", "Citation", "ca-lpc", "ca-cpc", "MarginOfError", "SampleSize"];
const columns = ["Polling firm", "Last date<br>of polling<style>.a{}</style>", "Link", "LPC", "CPC[5]",
    "Margin<br>of error[2]", "Sample<br>size[3]"];
const row = ["Gallup", "October 18, 2015", "", "40", "30", "4.0", "1,000"];

function createPage(columns, rows, references = "", tableAttributes = 'class="wikitable"') {
    const toRow = (cells, tag) => `<tr>${cells.map(cell => `<${tag}>${cell}</${tag}>`).join("")}</tr>`;
    return `<h2>Polls</h2><table class="sidebar"><tr><td>Sidebar</td></tr></table>
        <table ${tableAttributes}>${toRow(columns, "th")}${rows.map(row => toRow(row, "td")).join("")}</table>
        <ol class="references">${references}</ol>`;
}

function createReference(id, links) {
    return `<li id="${id}"><span class="reference-text"><cite>${links}</cite></span></li>`;
}

function parse(html, options = {}) {
    const source = {
        url: "https://en.wikipedia.org/wiki/Polls", election: "ca-federal-42",
        tables: [{ section: "Polls", headings, ...options }]
    };
    return new WikipediaSource().parse(html, source, config);
}

test("polls are extracted from a table", t => {
    const warnings = t.mock.method(console, "warn", () => {});
    const polls = parse(createPage(columns, [
        ["2015 election", "October 19, 2015", "", "39.5", "31.9", "N/A", "17,559,353"],
        ["Nanos Research", "October 18, 2015", '<a href="#cite_note-1">[1]</a>', "39.1", "30.5", "±3.5 pp", "800 (1/3)"],
        ["An event"],
        ["Gallup[4]", "Unknown", "", "40", "30", "± 4.0", "1,049[2]"],
        ["New Pollster", "August 2015[note 1]", '<a href="https://example.com/b">PDF</a>', "40", "", "", ""]
    ], createReference("cite_note-1", '<a href="https://example.com/a">Poll</a>')));
    assert.equal(warnings.mock.callCount(), 1);
    const retrieved = new Date().toISOString().substring(0, 10);
    assert.deepEqual(polls, [{
        id: "ca-federal-42/nanos/2015-10-18/1",
        election: "ca-federal-42",
        period: "campaign_period",
        pollster: "nanos",
        dates: { start: null, end: "2015-10-18", precision: "day" },
        methods: null,
        rolling: { new: 1, of: 3 },
        results: [{ region: "ca", sample: 800, marginOfError: 3.5, parties: { "ca-lpc": 39.1, "ca-cpc": 30.5 }, others: null }],
        sources: [{
            type: "wikipedia", url: "https://en.wikipedia.org/wiki/Polls", retrieved, position: 1,
            citation: { url: "https://example.com/a", date: null },
            raw: { pollster: "Nanos Research", method: null }
        }]
    }, {
        id: "ca-federal-42/unknown-new-pollster/2015-08-01/1",
        election: "ca-federal-42",
        period: "pre-campaign_period",
        pollster: null,
        dates: { start: null, end: "2015-08-01", precision: "month" },
        methods: null,
        rolling: null,
        results: [{ region: "ca", sample: null, marginOfError: null, parties: { "ca-lpc": 40, "ca-cpc": null }, others: null }],
        sources: [{
            type: "wikipedia", url: "https://en.wikipedia.org/wiki/Polls", retrieved, position: 4,
            citation: { url: "https://example.com/b", date: null },
            raw: { pollster: "New Pollster", method: null }
        }]
    }]);
});

test("a new poll doesn't change the id of another poll from the same day", () => {
    const [older] = parse(createPage(columns, [row]));
    const polls = parse(createPage(columns, [row.with(3, "41"), row]));
    assert.equal(older.id, "ca-federal-42/gallup/2015-10-18/1");
    assert.deepEqual(polls.map(poll => [poll.id.at(-1), poll.results[0].parties["ca-lpc"]]), [["2", 41], ["1", 40]]);
});

test("links to wikipedia articles aren't used as citations", () => {
    const articles = ["/wiki/Toronto_Star", "https://en.wikipedia.org/wiki/Toronto_Star", "//en.wikipedia.org/wiki/A"];
    for (const article of articles) {
        const polls = parse(createPage(columns, [
            row.with(2, `<a href="${article}">Star</a>`),
            row.with(2, '<a href="#cite_note-1">[1]</a>'),
            row.with(2, '<a href="#cite_note-2">[2]</a>')
        ], createReference("cite_note-1", `<a href="${article}">Star</a>`) +
            createReference("cite_note-2", `<a href="${article}">Star</a><a href="https://example.com/a">Poll</a>`)));
        assert.deepEqual(polls.map(poll => poll.sources[0].citation?.url), [undefined, undefined, "https://example.com/a"]);
    }
});

test("columns are found using their name, wherever they are", () => {
    const expected = parse(createPage(columns, [row]));
    const add = (cells, cell, index) => cells.toSpliced(index, 0, cell);
    for (const index of [0, 5]) {
        assert.deepEqual(parse(createPage(add(columns, "Undecided", index), [add(row, "13", index)])), expected);
    }
    const swap = cells => cells.with(3, cells[4]).with(4, cells[3]);
    assert.deepEqual(parse(createPage(swap(columns), [swap(row)])), expected);
});

test("fails when a column is missing or there twice", () => {
    const page = createPage(columns, [row]);
    assert.throws(() => parse(page, { headings: [...headings, "Others"] }), /'Others'.*found 0/);
    assert.throws(() => parse(createPage(columns.with(4, "LPC"), [row])), /'ca-lpc'.*found 2/);
});

test("columns can have another name, and two headings can share one", () => {
    const page = createPage(["Pollster/Client", ...columns.slice(1, 3), "Lib–Dem", ...columns.slice(4)], [
        row.with(0, 'Nanos Research/CTV <a href="#cite_note-nb1">[nb 1]</a><a href="#cite_note-1">[1]</a>')
    ], createReference("cite_note-nb1", "Only a note") + createReference("cite_note-1", '<a href="https://example.com/a">Poll</a>'));
    const names = { PollingFirm: "Pollster / Client", Citation: "Pollster / Client", "ca-lpc": "Lib-Dem" };
    const [poll] = parse(page, { names, hasClient: true });
    assert.deepEqual([poll.pollster, poll.sources[0].raw.pollster], ["nanos", "Nanos Research"]);
    assert.equal(poll.sources[0].citation.url, "https://example.com/a"); // Notes don't have a source
    assert.equal(poll.results[0].parties["ca-lpc"], 40);
    assert.throws(() => parse(page), /'PollingFirm'.*found 0/);
});

test("election results aren't polls, even if they don't say so in the pollster column", () => {
    const polls = parse(createPage(columns, ["–", "N/A", "—N/a", "2015 election", ""].map(name => row.with(0, name)).concat([row])));
    assert.equal(polls.length, 1);
});

test("tables without a class are supported, and missing headers fail", () => {
    assert.equal(parse(createPage(columns, [row], "", "")).length, 1);
    assert.throws(() => parse(createPage(columns, [row]), { section: "Missing" }), /Header not found/);
    assert.throws(() => parse(createPage(columns, [])), /No polls found/);
});

test("a link without a title is still a citation", () => {
    const getCitation = cell => parse(createPage(columns, [row.with(2, cell)], ""))[0].sources[0].citation;
    assert.deepEqual(getCitation('<a class="external autonumber" href="https://example.com/a"></a>'),
        { url: "https://example.com/a", date: null });
    assert.equal(getCitation(""), null);
    assert.equal(getCitation("PDF"), null);
});

test("the date of a citation can be missing or invalid", () => {
    const getCitation = details => parse(createPage(columns, [row.with(2, '<a href="#cite_note-1">[1]</a>')],
        `<li id="cite_note-1"><span class="reference-text"><cite><a href="https://example.com/a">Poll</a>${details}</cite></span></li>`
    ))[0].sources[0].citation;
    const url = "https://example.com/a";
    assert.deepEqual(getCitation(""), { url, date: null });
    assert.deepEqual(getCitation('<span class="reference-accessdate">. Retrieved someday</span>'), { url, date: null });
    assert.deepEqual(getCitation('<span class="reference-accessdate">. Retrieved October 20, 2015</span>'), { url, date: "2015-10-20" });
    assert.deepEqual(getCitation('<span title="rft.date=2015-10&amp;rft.pub=Gallup"></span>'),
        { url, date: "2015-10", sourceExt: { "rft.pub": "Gallup" } });
});

test("offline sources keep their details, but a link is better", () => {
    const offline = '<li id="cite_note-1"><span class="reference-text"><cite><a href="/wiki/Star">Star</a></cite>' +
        '<span title="rft.jtitle=Toronto+Star&amp;rft.atitle=Tied&amp;rft.date=1988-11-14"></span></span></li>';
    const getCitation = cell => parse(createPage(columns, [row.with(2, cell)],
        offline + createReference("cite_note-2", '<a href="https://example.com/a">Poll</a>')))[0].sources[0].citation;
    assert.deepEqual(getCitation('<a href="#cite_note-1">[1]</a>'),
        { url: null, date: "1988-11-14", sourceExt: { "rft.jtitle": "Toronto Star", "rft.atitle": "Tied" } });
    assert.equal(getCitation('<a href="#cite_note-1">[1]</a><a href="#cite_note-2">[2]</a>').url, "https://example.com/a");
});

test("references that are only text are used if they have a year, otherwise they're notes", () => {
    const getCitation = text => parse(createPage(columns, [row.with(2, '<a href="#cite_note-1">[1]</a>')],
        `<li id="cite_note-1"><span class="reference-text">${text}</span></li>`))[0].sources[0].citation;
    assert.deepEqual(getCitation("Le <i>Soleil</i>, 11 November 1988"),
        { url: null, date: null, sourceExt: { text: "Le Soleil, 11 November 1988" } });
    assert.equal(getCitation("Renua is not mentioned."), null);
});
