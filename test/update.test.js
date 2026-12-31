import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import axios from "axios";
import { loadConfig } from "../src/config.js";
import { update } from "../src/update.js";
import { handlers } from "../src/compare.js";
import { getPages } from "./pages/pages.js";
import { createPdf, createReport } from "./reports/reports.js";

const expectedDirectory = new URL("expected/", import.meta.url).pathname;
// /v1/ only has national polls from Canada
const expectedDirectories = ["v1", "v2/ie", ...loadConfig("ca").sources.wikipediaRegions
    .map(source => `v2/ca/${source.election.replace("ca-", "")}/regions`)];
const websiteDir = new URL("../website/", import.meta.url).pathname;
const pages = new Map(getPages().map(({ name, url }) => [url, name]));

function readFiles(directory) {
    return Object.fromEntries(fs.readdirSync(directory, { recursive: true }).sort()
        .filter(file => file.endsWith(".json"))
        .map(file => [file.replaceAll("\\", "/"), fs.readFileSync(path.join(directory, file), "utf8")]));
}

function assertSameFiles(directory, expectedDirectory) {
    const files = readFiles(directory);
    const expected = readFiles(expectedDirectory);
    assert.deepEqual(Object.keys(files), Object.keys(expected));
    for (const file in expected) {
        assert.equal(files[file], expected[file], file);
    }
}

// A report that Wikipedia doesn't have yet, so there's nothing to compare
const reportUrl = "https://nanos.co/wp-content/uploads/2026/12/a.pdf";
const getPosts = () => [{ content: { rendered: `<a href="${reportUrl}">` } }];
const getPendingReport = url => url === reportUrl ? createPdf(createReport({ date: "December 31, 2026" })) : getPosts();

// Creates a function that runs an update using the saved pages, and returns what it did
function setup(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pollster-update-")) + "/";
    t.after(() => fs.rmSync(directory, { recursive: true }));
    for (const method of ["log", "warn", "error"]) {
        t.mock.method(console, method, () => {});
    }
    Object.values(handlers).forEach(handler =>
        t.mock.method(handler, "isReport", url => url === reportUrl && handler.id === "nanos")); // Not the real ones that Wikipedia links to
    const run = async (output, api = "missing", { failing = [], edit = html => html, getReport = getPendingReport } = {}) => {
        const requests = [];
        const messages = [];
        t.mock.method(axios, "get", async url => {
            if (url.startsWith("https://nanos.co/")) {
                return { data: getReport(url) };
            }
            const name = pages.get(url);
            if (!name) { // The links on Wikipedia, which are all dead here
                throw Object.assign(new Error("Request failed"), { response: { status: 404 } });
            }
            requests.push(name);
            if (failing.includes(name)) {
                throw new Error("Request failed");
            }
            return { data: edit(fs.readFileSync(new URL(`pages/${name}.html`, import.meta.url), "utf8"), name) };
        });
        t.mock.method(axios, "post", async (_, message) => messages.push(message));
        process.env.ALERTS_DISCORD_WEBHOOK = "https://example.com/";
        const outputDir = `${directory}${output}/`;
        await update({ baseUrl: "https://api.pollsteraudit.ca/", websiteDir, apiDir: `${directory}${api}/`, outputDir });
        return { outputDir, requests, embeds: messages.flatMap(message => message.embeds) };
    };
    return Object.assign(run, { directory });
}

test("the saved pages create the expected files", async t => {
    const { outputDir, requests } = await setup(t)("first");
    assert.equal(requests.length, pages.size);
    if (process.env.UPDATE_EXPECTED) {
        fs.rmSync(expectedDirectory, { recursive: true, force: true });
        for (const directory of expectedDirectories) {
            fs.cpSync(outputDir + directory, expectedDirectory + directory, {
                recursive: true, filter: file => !file.endsWith(".html")
            });
        }
    }
    expectedDirectories.forEach(directory => assertSameFiles(outputDir + directory, expectedDirectory + directory));
});

test("an update without changes only downloads the pages that aren't locked, and has the same output", async t => {
    const run = setup(t);
    const first = await run("first");
    // Pretend that the first update was a while ago
    const file = first.outputDir + "_saved/polls/ca-federal-46/wikipedia.json";
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/"retrieved":"[^"]+"/g, '"retrieved":"2026-01-01"'));
    const second = await run("second", "first");
    assert.deepEqual(second.requests, ["2026", "2025", "ie-dail-35"]);
    assert.deepEqual(second.embeds, []);
    // Every update checks a few more links
    [first, second].forEach(({ outputDir }) => fs.rmSync(outputDir + "_saved/checked", { recursive: true }));
    assertSameFiles(second.outputDir, first.outputDir);
});

test("a locked page is downloaded again if its config changed", async t => {
    const run = setup(t);
    const first = await run("first");
    const file = first.outputDir + "_saved/polls/ca-federal-20/wikipedia.json";
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ ...saved, configHash: "0".repeat(64) }));
    // Uses the saved polls when that fails, and tries again on the next update
    const second = await run("second", "first", { failing: ["1945"] });
    assert.deepEqual(second.requests, ["2026", "2025", "1945", "ie-dail-35"]);
    assert.equal(second.embeds.length, 1);
    const third = await run("third", "second");
    assert.deepEqual(third.requests, ["2026", "2025", "1945", "ie-dail-35"]);
    assert.deepEqual((await run("fourth", "third")).requests, ["2026", "2025", "ie-dail-35"]);
});

test("a source that stops working uses the saved polls, and is only sent to discord once", async t => {
    const run = setup(t);
    const first = await run("first");
    const second = await run("second", "first", { failing: ["2026"] });
    assert.deepEqual(second.embeds.map(embed => embed.description), ["• ca-federal-46/wikipedia: Request failed\n• ca-federal-46/wikipedia-regions: Request failed"]);
    assertSameFiles(second.outputDir + "v1", first.outputDir + "v1");
    assert.deepEqual((await run("third", "second", { failing: ["2026"] })).embeds, []);
    // Sent again if it breaks after being fixed
    await run("fourth", "third");
    assert.equal((await run("fifth", "fourth", { failing: ["2026"] })).embeds.length, 1);
});

test("reports from pollsters are compared, but don't change the api unless wikipedia links to them", async t => {
    const run = setup(t);
    const getReport = url => url === reportUrl ? createPdf(createReport()) : getPosts();
    // The website of a pollster being down can't stop the update
    const fail = () => { throw new Error("Request failed"); };
    const first = await run("first", "missing", { getReport: fail });
    assert.ok(first.embeds.some(embed => embed.description === "• ca-federal-46/nanos: Request failed"));
    const second = await run("second", "first", { getReport });
    assert.equal(second.embeds.length, 1);
    assert.match(second.embeds[0].description, /^• Nanos, 2026-12-11: Wikipedia has another /);
    assertSameFiles(second.outputDir + "v1", first.outputDir + "v1");
    assert.deepEqual((await run("third", "second", { getReport })).embeds, []);
    const fourth = await run("fourth", "third", { getReport: fail });
    assert.deepEqual(fourth.embeds.map(embed => embed.description), ["• ca-federal-46/nanos: Request failed"]);
    assertSameFiles(fourth.outputDir + "v1", first.outputDir + "v1");
});

test("the numbers from a report replace the ones on wikipedia if it has the same link", async t => {
    const run = setup(t);
    const getReport = url => url === reportUrl ? createPdf(createReport()) : getPosts();
    const link = /https:\/\/nanos\.co\/[^"]*2026-12-11[^"]*\.pdf/g;
    const edit = (html, name) => name === "2026" ? html.replace(link, reportUrl) : html;
    const getPoll = ({ outputDir }) => JSON.parse(fs.readFileSync(outputDir + "v2/ca/federal-46/polls.json", "utf8"))
        .polls.find(poll => poll.id === "ca-federal-46/nanos/2026-12-11/1");
    const readV1 = ({ outputDir }) => fs.readFileSync(outputDir + "v1/2026/pre-campaign_period.json", "utf8");
    const first = await run("first", "missing", { getReport, edit });
    assert.deepEqual([getPoll(first).sample, getPoll(first).parties["ca-lpc"]], [1043, 40.1]);
    assert.deepEqual(getPoll(first).sources.map(source => source.type), ["pollster", "wikipedia"]);
    assert.match(readV1(first), /"nanos[^\]]*40\.1/i);
    // Wikipedia's numbers are back once the link is gone
    const second = await run("second", "first", { getReport });
    assert.notEqual(getPoll(second).parties["ca-lpc"], 40.1);
    assert.ok(!fs.existsSync(second.outputDir + "_saved/polls/ca-federal-46/nanos.json"));
    assert.notEqual(readV1(second), readV1(first));
});

test("a table with other columns uses the saved polls", async t => {
    const run = setup(t);
    const first = await run("first");
    const edit = (html, name) => name === "2026" ? html.replace(">LPC<", ">Liberal<") : html;
    const second = await run("second", "first", { edit });
    assert.match(second.embeds[0].description, /Expected a single column for 'ca-lpc'/);
    assertSameFiles(second.outputDir + "v1", first.outputDir + "v1");
});

test("a problem with a regional table doesn't hold back the national polls", async t => {
    const run = setup(t);
    const first = await run("first");
    const edit = (html, name) => name === "2026" ? html.replace("<h3>Alberta</h3>", "<h3>AB</h3>").replace(">Nanos Research", ">Nanos") : html;
    const second = await run("second", "first", { edit });
    assert.deepEqual(second.embeds.map(embed => embed.description), ["• ca-federal-46/wikipedia-regions: Header not found: Alberta"]);
    assertSameFiles(second.outputDir + "v2/ca/federal-46/regions", first.outputDir + "v2/ca/federal-46/regions");
    const read = ({ outputDir }) => fs.readFileSync(outputDir + "v1/2026/pre-campaign_period.json", "utf8");
    assert.notEqual(read(second), read(first));

    // Also without any saved polls. The next update tries again
    const third = await run("third", "missing", { edit });
    assert.match(third.embeds.map(embed => embed.description).join(), /wikipedia-regions: Header not found: Alberta/);
    assert.equal(read(third), read(second));
    assert.ok(!fs.existsSync(third.outputDir + "v2/ca/federal-46/regions"));
    const fourth = await run("fourth", "third");
    assertSameFiles(fourth.outputDir + "v2/ca/federal-46/regions", first.outputDir + "v2/ca/federal-46/regions");
});

test("nothing is written if a source fails without any saved polls", async t => {
    const run = setup(t);
    await assert.rejects(run("first", "missing", { failing: ["1984"] }), /ca-federal-33\/wikipedia.*no saved polls/);
    assert.deepEqual(fs.readdirSync(run.directory), []);
});
