import test from "node:test";
import assert from "node:assert/strict";
import * as cheerio from "cheerio";
import { WikipediaResolver } from "../src/sourceResolvers/WikipediaResolver.js";

const headings = ["PollingFirm", "Date", "Citation", "LPC", "CPC", "MarginOfError", "SampleSize"];
const columns = ["Polling firm", "Last date<br>of polling<style>.a{}</style>", "Link", "LPC", "CPC[5]",
    "Margin<br>of error[2]", "Sample<br>size[3]"];

function createResolver() {
    return new WikipediaResolver({ apiDir: "./missing/", pollsterIndex: [] });
}

function createPage(columns, rows, references = "", tableAttributes = 'class="wikitable"') {
    const toRow = (cells, tag) => `<tr>${cells.map(cell => `<${tag}>${cell}</${tag}>`).join("")}</tr>`;
    return cheerio.load(`<h2>Polls</h2><table class="sidebar"><tr><td>Sidebar</td></tr></table>
        <table ${tableAttributes}>${toRow(columns, "th")}${rows.map(row => toRow(row, "td")).join("")}</table>
        <ol class="references">${references}</ol>`);
}

function createReference(id, links) {
    return `<li id="${id}"><span class="reference-text"><cite>${links}</cite></span></li>`;
}

async function parse($, headings, ignoreColumns = []) {
    const resolver = createResolver();
    const options = { headings, ignoreColumns, forceIndexAsNumber: true, stripHtmlFromCells: false };
    const table = resolver.getTableFromWikipediaPage($, "Polls", options);
    const citations = [];
    return { polls: await resolver.processTable($, table, headings, citations, ignoreColumns), citations };
}

const date = Date.UTC(2015, 9, 18);

test("polls are extracted from a table", async () => {
    const $ = createPage(columns, [
        ["2015 election", "October 19, 2015", "", "39.5", "31.9", "N/A", "17,559,353"],
        ["Nanos Research", "October 18, 2015", '<a href="#cite_note-1">[1]</a>', "39.1", "30.5", "±3.5 pp", "800"],
        ["An event"],
        ["Gallup[4]", "Unknown", "", "40", "30", "± 4.0", "1,049[2]"],
        ["Gallup[4]", "October 18, 2015[note 1]", '<a href="https://example.com/b">PDF</a>', "40", "30", "± 4.0", "1,049[2]"]
    ], createReference("cite_note-1", '<a href="https://example.com/a">Poll</a>'));
    const { polls, citations } = await parse($, headings);
    assert.deepEqual(polls, [
        ["Nanos Research", date, "https://example.com/a", 39.1, 30.5, 3.5, 800],
        ["Gallup", date, "https://example.com/b", 40, 30, 4, 1049]
    ]);
    assert.deepEqual(citations.map(citation => citation.url), ["https://example.com/a", "https://example.com/b"]);
});

test("links to wikipedia articles aren't used as citations", async () => {
    const articles = ["/wiki/Toronto_Star", "https://en.wikipedia.org/wiki/Toronto_Star", "//en.wikipedia.org/wiki/A"];
    for (const article of articles) {
        const row = link => ["Gallup", "October 18, 2015", link, "40", "30", "", ""];
        const $ = createPage(columns, [
            row(`<a href="${article}">Star</a>`),
            row('<a href="#cite_note-1">[1]</a>'),
            row('<a href="#cite_note-2">[2]</a>')
        ], createReference("cite_note-1", `<a href="${article}">Star</a>`) +
            createReference("cite_note-2", `<a href="${article}">Star</a><a href="https://example.com/a">Poll</a>`));
        const { polls, citations } = await parse($, headings);
        assert.deepEqual(polls.map(poll => poll[2]), ["", "", "https://example.com/a"], article);
        assert.equal(citations.length, 1);
    }
});

test("ignored columns are skipped, wherever they are", async () => {
    const withUndecided = (cells, cell, index) => cells.toSpliced(index, 0, cell);
    const row = ["Gallup", "October 18, 2015", "", "40", "30", "4.0", "1,000"];
    for (const index of [0, 5]) {
        const $ = createPage(withUndecided(columns, "Undecided", index), [withUndecided(row, "13", index)]);
        const { polls } = await parse($, headings, [index]);
        assert.deepEqual(polls, [["Gallup", date, "", 40, 30, 4, 1000]]);
    }
});

test("fails when the columns don't match the config", async () => {
    const row = ["Gallup", "October 18, 2015", "", "40", "30", "4.0", "1,000"];
    // The headings used by 2015 & 2019 had an extra column, which shifted everything after it
    await assert.rejects(parse(createPage(columns, [row]), headings.toSpliced(5, 0, "Others")), /'Others'/);
    // Parties being moved around on wikipedia
    const swapped = columns.with(3, "CPC").with(4, "LPC");
    await assert.rejects(parse(createPage(swapped, [row]), headings), /'LPC'/);
});

test("tables without a class are supported, and missing headers fail", () => {
    const resolver = createResolver();
    const options = { headings, forceIndexAsNumber: true };
    const $ = createPage(columns, [["Gallup", "October 18, 2015", "", "40", "30", "4.0", "1,000"]], "", "");
    assert.ok(resolver.getTableFromWikipediaPage($, "Polls", options).length > 0);
    assert.throws(() => resolver.getTableFromWikipediaPage($, "Missing", options), /Header not found/);
});

test("an invalid access date doesn't stop the update", () => {
    const $ = cheerio.load(`<li><span class="reference-text"><cite>
        <span class="reference-accessdate">. Retrieved someday</span></cite></span></li>`);
    assert.deepEqual(createResolver().getWikipediaDateAndSourceExt($("li")), [null, null]);
});
