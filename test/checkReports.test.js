import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkReports } from "../src/checkReports.js";
import { loadConfig } from "../src/config.js";
import { getSchemaErrors } from "../src/schemas.js";
import { createPdf } from "./reports/reports.js";

const config = loadConfig("ca");
const election = config.elections.find(({ id }) => id === "ca-federal-42");
const url = "https://example.com/poll.html";
const parties = { "ca-lpc": 34, "ca-cpc": 31, "ca-ndp": 21, "ca-bq": 6, "ca-gpc": 7 };
const filler = "This is only here since a page without much text only has images. ".repeat(6);
const article = `The poll was conducted from May 3 to 6, 2015 with 1,204 Canadians, and has a margin of error of plus or minus 2.8%. Nationally,
    the Liberals are at 34%, the Conservatives at 31%, the NDP at 21%, the Bloc at 6%, and the Greens at 7%.`;
const page = text => Buffer.from(`<html><body><article>${filler}${text}</article></body></html>`);

function createPoll({ link = url, pollster = "decima", end = "2015-05-06", region = "ca", ...result } = {}) {
    return {
        pollster, dates: { start: null, end, precision: "day" },
        results: [{ region, sample: 1204, marginOfError: 2.8, parties, others: null, ...result }],
        sources: [{ type: "wikipedia", citation: { url: link } }]
    };
}

// Creates a function that checks the polls, using what it saved the last time. Pages that are a number fail with that status
function setup(t) {
    const apiDir = fs.mkdtempSync(path.join(os.tmpdir(), "pollster-check-")) + "/";
    t.after(() => fs.rmSync(apiDir, { recursive: true, force: true }));
    ["log", "warn"].forEach(method => t.mock.method(console, method, () => {}));
    return Object.assign(async (polls, pages, left = 20, until = undefined) => {
        const downloads = [];
        const getFile = async url => {
            downloads.push(url);
            const file = pages[url] ?? 404;
            if (typeof file === "string") {
                throw Object.assign(new Error("Request failed"), { code: file });
            }
            if (typeof file === "number") {
                throw Object.assign(new Error("Request failed"), { response: { status: file } });
            }
            return new Uint8Array(file);
        };
        const file = await checkReports(election, config, polls, { apiDir }, { left, until }, { getFile });
        if (file) {
            assert.deepEqual(getSchemaErrors("data/checked", file[1]), []);
            fs.mkdirSync(path.dirname(apiDir + file[0]), { recursive: true });
            fs.writeFileSync(`${apiDir}${file[0]}.json`, JSON.stringify(file[1]));
        }
        const reports = file?.[1].reports ?? [];
        return { downloads, reports, statuses: reports.map(({ status, differences }) => [status, ...differences].join(" ")) };
    }, { apiDir });
}

test("links are only downloaded again when wikipedia changes", async t => {
    const check = setup(t);
    const pages = { [url]: page(article) };
    const first = await check([createPoll()], pages);
    assert.deepEqual([first.downloads, first.statuses], [[url], ["same"]]);
    assert.doesNotMatch(JSON.stringify(first.reports), /1204|2\.8/); // Pollsters didn't let us use their numbers
    assert.deepEqual((await check([createPoll()], pages)).downloads, []);
    const changed = await check([createPoll({ sample: 1024, marginOfError: 3.8, parties: { ...parties, "ca-gpc": 4 } })], pages);
    assert.deepEqual([changed.downloads, changed.statuses], [[url], ["different sample marginOfError ca-gpc"]]);
});

test("another poll isn't a difference", async t => {
    const check = setup(t);
    const other = { "ca-lpc": 40, "ca-cpc": 25, "ca-ndp": 15, "ca-bq": 6, "ca-gpc": 7 };
    assert.deepEqual((await check([createPoll({ parties: other })], { [url]: page(article) })).statuses, ["unsure"]);
    assert.deepEqual((await check([createPoll({ end: "2015-05-08" })], { [url]: page(article) })).statuses, ["different date"]);
});

test("it's not a difference when the report also has the number from wikipedia", async t => {
    const check = setup(t);
    const getStatus = async greens => (await check([createPoll()], { [url]: page(article.replace("the Greens at 7%", greens)) })).statuses;
    assert.deepEqual(await getStatus("the Greens at 9%, or 7% with everyone else"), ["unsure"]);
    fs.rmSync(check.apiDir, { recursive: true });
    assert.deepEqual(await getStatus("the Greens at 9%"), ["different ca-gpc"]);
});

test("dead links use the copy from the internet archive, except for nanos", async t => {
    const check = setup(t);
    const copy = `https://web.archive.org/web/20150506id_/${url}`;
    const polls = [createPoll(), createPoll({ pollster: "nanos", link: url + "?nanos" })];
    const { downloads, statuses } = await check(polls, { [copy]: page(article) });
    assert.deepEqual(downloads, [url, copy, url + "?nanos"]);
    assert.deepEqual(statuses.toSorted(), ["missing", "same"]);
    // Some websites send every dead link to their homepage
    const home = await check([createPoll({ end: "2015-05-07" })], { [url]: page("The latest news and weather.") });
    assert.deepEqual([home.downloads.length, home.statuses], [2, ["missing"]]);
});

test("websites that we never use are left alone, and other problems are only tried a few times", async t => {
    const check = setup(t);
    const polls = [createPoll({ link: "https://twitter.com/a/status/1" }), createPoll({ link: "https://example.com/b", end: "2015-05-05" }), createPoll()];
    const pages = { "https://example.com/b": 403, [url]: 503 };
    const first = await check(polls, pages);
    assert.deepEqual(first.downloads.toSorted(), ["https://example.com/b", url]);
    assert.deepEqual(first.statuses.toSorted(), ["blocked", "blocked", "failed"]);
    assert.deepEqual((await check(polls, pages)).downloads.toSorted(), ["https://example.com/b", url]);
    assert.deepEqual((await check(polls, pages)).downloads.toSorted(), ["https://example.com/b", url]);
    assert.deepEqual((await check(polls, pages)).downloads, []);
});

test("an update only checks a few links, starting with the newest polls", async t => {
    const check = setup(t);
    const polls = [1, 2, 3].map(i => createPoll({ link: url + "?" + i, end: `2015-05-0${i}` }));
    const pages = Object.fromEntries(polls.map((poll, i) => [url + "?" + (i + 1), page(article)]));
    assert.deepEqual((await check(polls, pages, 2)).downloads, [url + "?3", url + "?2"]);
    const second = await check(polls, pages, 2);
    assert.deepEqual([second.downloads, second.reports.length], [[url + "?1"], 3]);
});

test("a link can be for more than one region, and is only downloaded once", async t => {
    const check = setup(t);
    const quebec = { "ca-lpc": 30, "ca-cpc": 15, "ca-ndp": 27, "ca-bq": 24 };
    const table = `Total ON QC Liberal 34% 38% 30% Conservative 31% 36% 15% NDP 21% 19% 27% Bloc 6% - 24% Green 7% 7% 4%`;
    const polls = [createPoll(), createPoll({ region: "ca-qc", sample: 300, marginOfError: 5.7, parties: quebec })];
    const { downloads, statuses } = await check(polls, { [url]: page(article + table) });
    assert.deepEqual([downloads, statuses], [[url], ["same", "same"]]); // The sample of a region usually isn't in there
});

test("pages that only have images use the pdf that they link to", async t => {
    const check = setup(t);
    const pdf = "https://example.com/tables.pdf";
    const pages = { [url]: page(`The Liberals and Conservatives are close. <a href="${pdf}">Tables</a>`), [pdf]: createPdf([filler, article.replace(/\s+/g, " ")]) };
    const { downloads, statuses } = await check([createPoll()], pages);
    assert.deepEqual([downloads, statuses], [[url, pdf], ["same"]]);
    // Nanos only lets us use the links on Wikipedia
    assert.deepEqual((await check([createPoll({ pollster: "nanos" })], pages)).downloads, [url]);
});

test("short pages can link to the report", async t => {
    const link = "https://example.com/tables.pdf";
    const polls = [createPoll()];
    const pages = { [url]: Buffer.from(`<p>Our new poll.</p><a href="${link}">Download</a>`), [link]: await createPdf([filler + article]) };
    assert.deepEqual((await setup(t)(polls, pages)).statuses, ["same"]);
    assert.deepEqual((await setup(t)(polls, { [url]: pages[url] })).statuses, ["images"]);
});

test("reports can include undecided voters, or only the two largest parties", async t => {
    const getStatus = async text => (await setup(t)([createPoll()], { [url]: page(text) })).statuses;
    const withUndecided = "Conducted from May 3 to 6, 2015. Liberal Party 28% Conservative Party 26% NDP 17% Bloc Quebecois 5% Green Party 6% Undecided 17% Total 100%";
    assert.deepEqual(await getStatus(withUndecided), ["same"]);
    assert.deepEqual(await getStatus(withUndecided.replace("NDP 17%", "NDP 22%")), ["unsure"]);
    const short = "The poll of 1,204 Canadians was conducted from May 3 to 6, 2015. Nationally, the Liberals are at 34% and the Conservatives at 31%.";
    assert.deepEqual(await getStatus(short), ["same"]);
    assert.deepEqual(await getStatus(short.replace("34%", "38%")), ["unsure"]);
});

test("a chart without names doesn't hide two parties that are swapped", async t => {
    const chart = " Decided vote 34% 31% 21% 7% 6% 1%";
    const getStatus = async (parties, text) => (await setup(t)([createPoll({ parties })], { [url]: page(text) })).statuses;
    const swapped = { ...parties, "ca-bq": 7, "ca-gpc": 6 };
    assert.deepEqual(await getStatus(parties, article + chart), ["same"]);
    assert.notDeepEqual(await getStatus({ ...swapped, "ca-bq": 9, "ca-gpc": 6 }, article + chart.replace("7%", "9%")), ["same"]);
    assert.deepEqual(await getStatus(parties, "Conducted from May 3 to 6, 2015 for the Liberals and Conservatives." + chart), ["same"]);
});

test("temporary problems are tried again", async t => {
    const archived = `https://web.archive.org/web/20150506id_/${url}`;
    for (const [problem, attempts] of [["ECONNREFUSED", 1], [429, 0], [503, 1]]) {
        const check = setup(t);
        const { reports } = await check([createPoll()], { [url]: 404, [archived]: problem });
        assert.deepEqual([reports[0].status, reports[0].attempts], ["failed", attempts], problem);
        assert.deepEqual((await check([createPoll()], { [url]: 404, [archived]: page(article) })).statuses, ["same"]);
    }
    // Dead websites, and when we're offline
    assert.deepEqual((await setup(t)([createPoll()], { [url]: "ENOTFOUND", [archived]: page(article) })).statuses, ["same"]);
    assert.deepEqual((await setup(t)([createPoll()], { [url]: "ENOTFOUND" })).statuses, ["missing"]);
    assert.deepEqual((await setup(t)([createPoll()], { [url]: "ENOTFOUND", [archived]: "ENOTFOUND" })).statuses, ["failed"]);
});

test("a website that gets too many requests is left alone until the next update", async t => {
    const check = setup(t);
    const polls = [1, 2, 3].map(i => createPoll({ link: `${url}?${i}`, end: `2015-05-0${i}` }));
    assert.deepEqual((await check(polls, { [`${url}?3`]: 429 })).downloads, [`${url}?3`]);
    // Links that weren't tried yet go first
    const other = createPoll({ link: "https://example.org/", end: "2014-05-06" });
    assert.equal((await check([...polls, other], {})).downloads[0], "https://example.org/");
});

test("an update stops when it takes too long", async t => {
    assert.deepEqual(await setup(t)([createPoll()], {}, 20, Date.now() - 1), { downloads: [], reports: [], statuses: [] });
});
