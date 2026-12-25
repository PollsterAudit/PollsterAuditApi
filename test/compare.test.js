import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import axios from "axios";
import { compareWithReports, getComparedPath, handlers } from "../src/compare.js";
import { loadConfig } from "../src/config.js";
import { mergePolls } from "../src/polls/merge.js";
import { getSchemaErrors } from "../src/schemas.js";
import { nanos } from "../src/sources/pollsters/nanos.js";
import { createPdf, createQuestionPages, createReport } from "./reports/reports.js";

const config = loadConfig("ca");
const publicSource = { ...config.sources.pollsters[0], compareOnly: false };
const source = { ...publicSource, compareOnly: true };
const folder = "https://nanos.co/wp-content/uploads/2026/12/";
const url = folder + "a.pdf";
const parties = { "ca-lpc": 40.1, "ca-cpc": 30.2, "ca-bq": 7.4, "ca-ndp": 15.3, "ca-gpc": 4.5, "ca-ppc": 2 };

function createPoll(result = {}, end = "2026-12-11", citation = null) {
    return {
        pollster: "nanos",
        dates: { start: null, end, precision: "day" },
        results: [{ region: "ca", sample: 1043, marginOfError: 3, parties, others: null, ...result }],
        sources: [{ type: "wikipedia", citation }]
    };
}

// Creates a function that compares the reports, using what it saved the last time
function setup(t, usedSource = source) {
    const apiDir = fs.mkdtempSync(path.join(os.tmpdir(), "pollster-compare-")) + "/";
    t.after(() => fs.rmSync(apiDir, { recursive: true }));
    ["log", "warn"].forEach(method => t.mock.method(console, method, () => {}));
    return async (polls, reports, limit = undefined) => {
        const downloads = [];
        t.mock.method(axios, "get", async requested => {
            if (requested === source.url) {
                if (!reports) {
                    throw new Error("Request failed");
                }
                return { data: Object.keys(reports).map(url => ({ content: { rendered: `<a href="${url}">` } })) };
            }
            downloads.push(requested);
            if (!reports[requested]) {
                // false is a connection that was refused, so there's no response
                const response = reports[requested] === false ? undefined : { status: reports[requested] === null ? 500 : 404 };
                throw Object.assign(new Error("Request failed"), { response });
            }
            return { data: createPdf(reports[requested]) };
        });
        const alerts = [];
        const { files, polls: reportPolls } = await compareWithReports(usedSource, config, polls, { apiDir }, alerts, limit);
        for (const [name, data] of files) {
            const schema = name === getComparedPath(usedSource) ? "data/compared" : "data/saved-polls";
            assert.deepEqual(getSchemaErrors(schema, data), []);
            fs.mkdirSync(path.dirname(`${apiDir}${name}`), { recursive: true });
            fs.writeFileSync(`${apiDir}${name}.json`, JSON.stringify(data));
        }
        return { downloads, alerts, files, polls: reportPolls, reports: files[0][1].reports };
    };
}

test("reports are only downloaded again when wikipedia changes", async t => {
    const compare = setup(t);
    const reports = { [url]: createReport() };
    const first = await compare([createPoll()], reports);
    assert.deepEqual(first.downloads, [url]);
    assert.deepEqual([first.reports[0].status, first.alerts], ["same", []]);
    assert.deepEqual((await compare([createPoll()], reports)).downloads, []);
    const changed = await compare([createPoll({ sample: 1000 })], reports);
    assert.deepEqual(changed.downloads, [url]);
    assert.deepEqual(changed.reports[0].differences, ["sample"]);
});

test("the numbers have to be exactly the same", async t => {
    const compare = setup(t);
    const reports = { [url]: createReport() };
    const poll = createPoll({ sample: 1000, marginOfError: 3.1, parties: { ...parties, "ca-gpc": 2, "ca-ppc": 4.5 } });
    const { alerts, reports: [report] } = await compare([poll], reports);
    assert.deepEqual(report.differences, ["sample", "marginOfError", "ca-gpc", "ca-ppc"]);
    assert.deepEqual(alerts, [{
        type: "conflict", id: "ca-federal-46/nanos/2026-12-11",
        text: `Nanos, 2026-12-11: Wikipedia has another sample size, margin of error, GPC, PPC. ${url}`
    }]);
    // Still there without downloading it again, in case discord was down
    const second = await compare([poll], reports);
    assert.deepEqual([second.downloads, second.alerts], [[], alerts]);
    // Nothing that's saved can have the numbers of the pollster
    assert.ok(!/40\.1|1043|1,043/.test(JSON.stringify(second.files)));
    assert.deepEqual([second.files.length, second.polls], [1, []]);
    assert.deepEqual((await compare([createPoll()], reports)).alerts, []);
});

test("wikipedia isn't blamed when the report has two different numbers", async t => {
    const poll = createPoll({ parties: { ...parties, "ca-ndp": 15, "ca-gpc": 2, "ca-ppc": 4.5 } });
    const { alerts, reports } = await setup(t)([poll], { [url]: createReport({ chart: [40.1, 30.2, 15.3, 7.4, 2, 4.5] }) });
    assert.deepEqual([reports[0].differences, reports[0].unclear], [["ca-ndp"], ["ca-gpc", "ca-ppc"]]);
    assert.match(alerts[0].text, /Wikipedia has another NDP, and the report has two different numbers for GPC, PPC\./);
});

test("reports wait until wikipedia has the poll", async t => {
    const compare = setup(t);
    const reports = { [url]: createReport() };
    const first = await compare([createPoll({}, "2026-12-04")], reports);
    assert.deepEqual([first.reports[0].status, first.alerts], ["pending", []]);
    assert.deepEqual((await compare([], reports)).downloads, []);
    const second = await compare([createPoll()], reports);
    assert.deepEqual([second.reports[0].status, second.downloads], ["same", [url]]);
});

test("a wrong date is found using the citation", async t => {
    const { reports } = await setup(t)([createPoll({}, "2026-12-10", { url })], { [url]: createReport() });
    assert.deepEqual(reports[0].differences, ["date"]);
});

test("unreadable reports aren't downloaded again, but failed downloads are", async t => {
    const compare = setup(t);
    const reports = { [url]: ["Another layout"], [folder + "b.pdf"]: null };
    const first = await compare([createPoll()], reports);
    assert.deepEqual(first.downloads, Object.keys(reports));
    assert.deepEqual(first.reports.map(report => report.status), ["unreadable"]);
    assert.deepEqual(first.alerts.map(alert => alert.type), ["source", "source"]);
    const second = await compare([createPoll()], reports);
    assert.deepEqual(second.downloads, [folder + "b.pdf"]);
    assert.equal(second.alerts.length, 2);
});

test("only a few reports are downloaded per update", async t => {
    const compare = setup(t);
    const reports = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(i =>
        [`${folder}${i}.pdf`, createReport({ date: `December ${20 - i}, 2026` })]));
    assert.deepEqual((await compare([], reports)).downloads, Object.keys(reports).slice(0, 5));
    assert.deepEqual((await compare([], reports)).downloads, Object.keys(reports).slice(5));
    assert.deepEqual((await compare([], reports)).downloads, []);
});

test("never throws, and keeps the results when the website is down", async t => {
    const compare = setup(t);
    const { reports } = await compare([createPoll({ sample: 1 })], { [url]: createReport() });
    const failed = await compare([createPoll({ sample: 1 })], null);
    assert.deepEqual(failed.reports, reports);
    assert.deepEqual(failed.alerts.map(alert => alert.type), ["source", "conflict"]);
});

test("a saved file that can't be read is ignored", async t => {
    const apiDir = fs.mkdtempSync(path.join(os.tmpdir(), "pollster-compare-")) + "/";
    t.after(() => fs.rmSync(apiDir, { recursive: true }));
    const file = `${apiDir}${getComparedPath(source)}.json`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{");
    t.mock.method(axios, "get", async () => { throw new Error("Request failed"); });
    assert.deepEqual((await compareWithReports(source, config, [], { apiDir }, [])).files[0][1].reports, []);
});

// A poll that can be merged
function createFullPoll(result, end = "2026-12-11", link = url) {
    return {
        ...createPoll(result, end, link && { url: link }), id: `ca-federal-46/nanos/${end}/1`, election: "ca-federal-46",
        period: "pre-campaign_period", methods: null, rolling: { new: 1, of: 4 }
    };
}

test("the numbers replace the ones from wikipedia", async t => {
    const compare = setup(t, publicSource);
    const reports = { [url]: createReport({ chart: [40.1, 30.2, 15.3, 7.4, 2, 4.5] }) };
    const wikipedia = createFullPoll({ sample: 1000, parties: { ...parties, "ca-lpc": 41, "ca-gpc": 2, "ca-ppc": 4.5 } });
    const { polls, alerts } = await compare([wikipedia], reports);
    // Mistakes on Wikipedia are still reported
    assert.deepEqual(alerts.map(alert => alert.id), ["ca-federal-46/nanos/2026-12-11"]);
    const [merged, ...others] = mergePolls([wikipedia], polls).polls;
    assert.deepEqual([merged.id, others], [wikipedia.id, []]);
    assert.deepEqual([merged.sources.map(source => source.type), merged.methods], [["pollster", "wikipedia"], ["telephone"]]);
    // The report has two different numbers for GPC and PPC, so those still come from Wikipedia
    assert.deepEqual(merged.results[0], {
        region: "ca", sample: 1043, marginOfError: 3, parties: { ...parties, "ca-gpc": 2, "ca-ppc": 4.5 }, others: null
    });
    // Uses the saved ones after that, including when their website is down
    const second = await compare([wikipedia], reports);
    assert.deepEqual([second.downloads, second.polls], [[], polls]);
    assert.deepEqual((await compare([wikipedia], null)).polls, polls);
    // Unless it's only compared
    assert.deepEqual((await setup(t)([wikipedia], reports)).polls, []);
});

test("the other questions are saved, but never the ones that are only compared", async t => {
    const reports = { [url]: createReport({ text: createQuestionPages() }) };
    const compare = setup(t, publicSource);
    const { polls: [poll] } = await compare([createFullPoll()], reports);
    assert.deepEqual(poll.questions.map(({ topic }) => topic), ["issues", "preferred-pm", "power-index"]);
    assert.deepEqual(mergePolls([createFullPoll()], [poll]).polls[0].questions, poll.questions);
    assert.deepEqual((await compare([createFullPoll()], reports)).polls, [poll]); // From the saved file
    for (const files of [(await setup(t)([createFullPoll()], reports)).files,
        (await setup(t, publicSource)([createFullPoll({}, undefined, null)], reports)).files]) {
        assert.ok(!/questions|Inflation|16\.5|50\.1/.test(JSON.stringify(files)));
    }
});

test("a question with something wrong doesn't affect the poll", async t => {
    const reports = { [url]: createReport({ text: createQuestionPages() }) };
    const parseQuestions = nanos.parseQuestions;
    const mock = t.mock.method(nanos, "parseQuestions", async (...args) => {
        const { questions, problems } = await parseQuestions(...args);
        questions[0].answers[0].party = "ca-unknown";
        questions[1].groups[0].values.pop();
        return { questions, problems };
    });
    const { polls: [poll], alerts } = await setup(t, publicSource)([createFullPoll()], reports);
    assert.deepEqual([poll.questions.map(({ topic }) => topic), alerts], [["power-index"], []]);
    mock.mock.mockImplementation(async () => { throw new Error("Another layout"); });
    const { polls: [other], reports: [report] } = await setup(t, publicSource)([createFullPoll()], reports);
    assert.deepEqual([other.questions, report.status], [undefined, "same"]);
});

test("links with characters that aren't allowed in a url are compared too", async t => {
    const { downloads, reports } = await setup(t)([createFullPoll({}, undefined, `${folder}É a.pdf`)], { [`${folder}%C3%89%20a.pdf`]: createReport() });
    assert.deepEqual([downloads.length, reports[0].status], [1, "same"]);
});

test("only the reports that wikipedia links to are used", async t => {
    const compare = setup(t, publicSource);
    const reports = { [url]: createReport() };
    const assertUnused = ({ files, polls }) => {
        assert.deepEqual([files.length, polls], [1, []]);
        assert.ok(!/40\.1|1043|1,043/.test(JSON.stringify(files)));
    };
    for (const link of [null, "https://nanosresearch.sharepoint.com/table", url.replace("https", "http"), folder + "b.pdf"]) {
        assertUnused(await setup(t, publicSource)([createFullPoll({}, undefined, link)], reports));
    }
    assertUnused(await setup(t, publicSource)([], reports));
    // The link has to be for the same poll. There's an alert for the date
    const otherDay = await setup(t, publicSource)([createFullPoll({}, "2026-12-10")], reports);
    assertUnused(otherDay);
    assert.match(otherDay.alerts[0].text, /Wikipedia has another date/);

    // Downloaded again once it's linked, but not before that
    assertUnused(await compare([createFullPoll({}, undefined, null)], reports));
    assert.deepEqual((await compare([createFullPoll({}, undefined, null)], reports)).downloads, []);
    const linked = await compare([createFullPoll()], reports);
    assert.deepEqual([linked.downloads, linked.polls.length, linked.files.length], [[url], 1, 2]);
    // Removed when the link is, including when their website is down
    assertUnused(await compare([createFullPoll({}, undefined, null)], null));
});

test("reports that are only linked on wikipedia are used too", async t => {
    const compare = setup(t, publicSource);
    const old = folder + "old.pdf";
    const dead = folder + "dead.pdf";
    const reports = { [url]: createReport(), [old]: createReport({ date: "December 4, 2026" }) };
    const inPosts = t.mock.method(nanos, "getReports", async () => [url]);
    const polls = [createFullPoll(), createFullPoll({}, "2026-12-04", old), createFullPoll({}, "2026-11-27", dead),
        createFullPoll({}, "2026-11-20", "https://example.com/a.pdf"), createFullPoll({}, "2026-11-13", folder + "Special-a.pdf")];
    const first = await compare(polls, reports);
    assert.deepEqual(first.downloads, [url, old, dead]);
    assert.deepEqual(first.polls.map(poll => poll.dates.end), ["2026-12-11", "2026-12-04"]);
    // Dead links aren't downloaded again, and only have an alert until they're fixed
    const second = await compare(polls, reports);
    assert.deepEqual(second.downloads, []);
    assert.deepEqual(second.alerts.map(alert => alert.text), [`Unable to read a report from Nanos: ${dead}`]);
    assert.deepEqual((await compare(polls.toSpliced(2, 1), reports)).alerts, []);
    assert.equal(inPosts.mock.callCount(), 3);
});

test("handlers without a list of reports only follow the links on wikipedia", async t => {
    const link = "https://abacusdata.ca/a/";
    const other = "https://abacusdata.ca/b/";
    const linked = { pollster: "abacus-data", election: "ca-federal-46", compareOnly: true };
    const compare = setup(t, linked);
    const report = { end: "2026-12-11", sample: 1043, marginOfError: 3.04, parties: { "ca-lpc": 40, "ca-cpc": 30 }, chart: null };
    const parse = t.mock.method(handlers["abacus-data"], "parse", async () => report);
    const createPoll = (end, url, result) => ({ ...createFullPoll(result, end, url), pollster: "abacus-data" });
    const page = { [link]: ["A page"], [other]: ["A page"] };
    // Two polls have the same link, so this only compares the one with the same date. Rounding isn't a mistake either
    const same = await compare([createPoll("2026-12-04", link, { sample: 5 }), createPoll("2026-12-11", link)], page);
    assert.deepEqual([same.downloads, same.reports[0].status, same.alerts], [[link], "same", []]);
    // Nothing is saved or used, even though the link and date match
    assert.deepEqual([same.files.length, same.polls], [1, []]);
    assert.ok(!/1043|40\.1/.test(JSON.stringify(same.files)));
    // The link says which poll it is, so a wrong date is found too
    const wrongDate = await compare([createPoll("2026-12-14", link), createPoll("2026-12-11", null)], page);
    assert.deepEqual(wrongDate.reports[0].differences, ["date"]);
    // Anything the report doesn't have isn't compared
    parse.mock.mockImplementation(async () => ({ ...report, end: null, sample: null, marginOfError: null, parties: { "ca-lpc": 41 } }));
    const partial = await compare([createPoll("2026-12-11", other)], page);
    assert.deepEqual(partial.reports.map(({ url, end, differences }) => [url, end, differences]), [[other, null, ["ca-lpc"]]]);
    // Reports that only have images are never downloaded again, and there's nothing to fix
    parse.mock.mockImplementation(async () => null);
    const images = await compare([createPoll("2026-12-11", link)], page);
    assert.deepEqual([images.reports[0].status, images.alerts], ["images", []]);
    assert.deepEqual((await compare([createPoll("2026-12-11", link)], page)).downloads, []);
});

const abacusSource = { pollster: "abacus-data", election: "ca-federal-46", compareOnly: false };
const abacusLink = "https://abacusdata.ca/a/";
const createAbacusPoll = (end, link, result) => ({ ...createFullPoll(result, end, link), pollster: "abacus-data", id: `ca-federal-46/abacus-data/${end}/1` });

test("a report without a date is only used if it's clear which poll it's for", async t => {
    const report = { end: null, methods: null, sample: 1050, marginOfError: null, parties: { "ca-lpc": 40, "ca-cpc": 30 }, chart: null };
    const parse = t.mock.method(handlers["abacus-data"], "parse", async () => ({ ...report }));
    const page = { [abacusLink]: ["A page"] };
    const compare = setup(t, abacusSource);
    const poll = createAbacusPoll("2026-12-11", abacusLink, { sample: null });
    const first = await compare([poll], page);
    assert.deepEqual(first.polls.map(({ dates, results: [{ sample }] }) => [dates.end, sample]), [["2026-12-11", 1050]]);
    // Wikipedia has more precise numbers
    assert.deepEqual(mergePolls([poll], first.polls).polls[0].results[0].parties, parties);
    parse.mock.mockImplementation(async () => ({ ...report, marginOfError: 3 }));
    for (const [marginOfError, expected] of [[3.04, 3.04], [3.1, 3], [null, 3]]) {
        const precise = createAbacusPoll("2026-12-11", abacusLink, { marginOfError });
        const { polls } = await setup(t, abacusSource)([precise], page);
        assert.equal(mergePolls([precise], polls).polls[0].results[0].marginOfError, expected);
    }
    parse.mock.mockImplementation(async () => ({ ...report }));
    assert.deepEqual((await compare([poll], page)).downloads, []);
    // Two polls have this link, or it could be the report of another poll
    assert.deepEqual((await setup(t, abacusSource)([poll, createAbacusPoll("2026-12-04", abacusLink)], page)).polls, []);
    assert.deepEqual((await setup(t, abacusSource)([createAbacusPoll("2026-12-11", abacusLink, { parties: { ...parties, "ca-cpc": 33 } })], page)).polls, []);
    parse.mock.mockImplementation(async () => ({ ...report, parties: {} }));
    assert.deepEqual((await setup(t, abacusSource)([poll], page)).polls, []);
});

test("a report with its results in an image still has the sample size", async t => {
    t.mock.method(handlers["abacus-data"], "parse", async () =>
        ({ end: "2026-12-11", methods: null, sample: 1050, marginOfError: null, parties: {}, chart: null }));
    const page = { [abacusLink]: ["A page"] };
    const compare = setup(t, abacusSource);
    const poll = createAbacusPoll("2026-12-11", abacusLink);
    const { polls } = await compare([poll], page);
    const [{ sample, parties: results }] = mergePolls([poll], polls).polls[0].results;
    assert.deepEqual([sample, results], [1050, parties]);
    assert.deepEqual((await compare([poll], page)).downloads, []);
    // It could be for either of these
    const other = { ...createAbacusPoll("2026-12-11", null), id: "ca-federal-46/abacus-data/2026-12-11/2" };
    const both = setup(t, abacusSource);
    assert.deepEqual((await both([poll, other], page)).polls, []);
    assert.deepEqual((await both([poll, other], page)).downloads, []);
});

test("a report that was probably misread is never used", async t => {
    const report = { end: "2026-12-11", methods: null, sample: 1050, marginOfError: null, parties: { "ca-lpc": 45, "ca-cpc": 45 }, chart: null };
    const parse = t.mock.method(handlers["abacus-data"], "parse", async () => ({ ...report }));
    const page = { [abacusLink]: ["A page"] };
    const poll = createAbacusPoll("2026-12-11", abacusLink);
    const compare = setup(t, abacusSource);
    const { polls, alerts, reports } = await compare([poll], page);
    assert.deepEqual([polls, reports[0].rejected], [[], true]);
    assert.match(alerts[0].text, /Wikipedia has another sample size, LPC, CPC/); // Somebody still has to look at it
    assert.deepEqual((await compare([poll], page)).downloads, []);
    // Used once Wikipedia has nearly the same
    const fixed = createAbacusPoll("2026-12-11", abacusLink, { parties: { ...parties, "ca-lpc": 43, "ca-cpc": 45 } });
    const second = await compare([fixed], page);
    assert.deepEqual(second.polls[0].results[0].parties, { "ca-lpc": 45, "ca-cpc": 45 });
    assert.equal(second.reports[0].rejected, undefined);
    // The parsers of Nanos know the whole format, so those can find larger mistakes
    parse.mock.restore();
    const nanosPoll = createFullPoll({ parties: { ...parties, "ca-lpc": 14 } });
    assert.equal((await setup(t, publicSource)([nanosPoll], { [url]: createReport() })).polls[0].results[0].parties["ca-lpc"], 40.1);
});

test("the table with the vote has to match wikipedia if the results are in an image", async t => {
    t.mock.method(handlers["abacus-data"], "parse", async () =>
        ({ end: "2026-12-11", methods: null, sample: 1050, marginOfError: null, parties: {}, chart: null }));
    const parseQuestions = t.mock.method(handlers["abacus-data"], "parseQuestions", async () => ({ questions: [], problems: [] }));
    await setup(t, abacusSource)([createAbacusPoll("2026-12-11", abacusLink)], { [abacusLink]: ["A page"] });
    assert.deepEqual(parseQuestions.mock.calls[0].arguments[1].parties, parties);
});

test("reports from past elections only add what wikipedia doesn't have", async t => {
    const report = { end: "2024-12-11", methods: null, sample: 1050, marginOfError: 3, parties: { "ca-lpc": 40, "ca-cpc": 30, "ca-gpc": 4 }, chart: null };
    t.mock.method(handlers["abacus-data"], "parse", async () => ({ ...report }));
    const pastSource = { ...abacusSource, election: "ca-federal-45" };
    const getResult = async result => {
        const poll = { ...createAbacusPoll("2024-12-11", abacusLink, result), id: "ca-federal-45/abacus-data/2024-12-11/1", election: "ca-federal-45" };
        const compare = setup(t, pastSource);
        const { polls } = await compare([poll], { [abacusLink]: ["A page"] });
        assert.deepEqual((await compare([poll], { [abacusLink]: ["A page"] })).downloads, []);
        return polls.length === 0 ? null : mergePolls([poll], polls).polls[0].results[0];
    };
    const same = { ...parties, "ca-gpc": null };
    const used = await getResult({ sample: null, marginOfError: 2.5, parties: same });
    assert.deepEqual([used.sample, used.marginOfError, used.parties], [1050, 2.5, same]);
    assert.equal(await getResult({ parties: { ...same, "ca-lpc": 41 } }), null);
});

test("the files that a report links to are used, if wikipedia links to the report", async t => {
    const tables = "https://abacusdata.ca/tables.pdf";
    const report = { end: "2026-12-11", methods: null, sample: 1043, marginOfError: null, parties: { "ca-lpc": 40, "ca-cpc": 30 }, chart: null };
    t.mock.method(handlers["abacus-data"], "parse", async () => ({ ...report }));
    t.mock.method(handlers["abacus-data"], "getLinked", () => [tables]);
    const parseQuestions = t.mock.method(handlers["abacus-data"], "parseQuestions", async () => ({ questions: [], problems: [] }));
    const reports = { [abacusLink]: ["A page"], [tables]: ["Tables"] };
    const getFiles = () => parseQuestions.mock.calls.at(-1).arguments[0].length;
    const poll = createAbacusPoll("2026-12-11", abacusLink);
    const compare = setup(t, abacusSource);
    assert.deepEqual([(await compare([poll], reports)).downloads, getFiles()], [[abacusLink, tables], 2]);
    assert.deepEqual((await compare([poll], reports)).downloads, []);
    // Can't be used for a poll with another date, or if its reports are only compared
    assert.deepEqual((await setup(t, abacusSource)([createAbacusPoll("2026-12-04", abacusLink)], reports)).downloads, [abacusLink]);
    assert.deepEqual((await setup(t, { ...abacusSource, compareOnly: true })([poll], reports)).downloads, [abacusLink]);
    // The rest of the report is still used if the file doesn't exist
    const dead = await setup(t, abacusSource)([poll], { [abacusLink]: ["A page"] });
    assert.deepEqual([dead.polls.length, getFiles()], [1, 1]);
    // If their website is down, the next update tries again
    const down = setup(t, abacusSource);
    const failed = await down([poll], { [abacusLink]: ["A page"], [tables]: null });
    assert.deepEqual([failed.polls.length, failed.reports.length], [0, 0]);
    assert.deepEqual([(await down([poll], reports)).polls.length, getFiles()], [1, 2]);
});

const olderSource = { pollster: "nanos", election: "ca-federal-39", compareOnly: false };
const olderFolder = "https://web.archive.org/web/2006/http://www.sesresearch.com/election/";

// Made up, but in the same format as the reports from 2006. Also has the poll from two days before
function createOlderReport(date, conservatives = [31, 32]) {
    const days = [`Jan ${date - 2}`, `Jan ${date}`];
    return ["REGIONAL BALLOTS (N=1,204 Canadians, 960 decided voters)", `Daily Election Update January ${date + 1}, 2006`,
        `Canada Atlantic Canada ${days.join(" ")} ${days.join(" ")} % % % %`, `Liberal 37 36 50 50 Conservative ${conservatives.join(" ")} 30 30`,
        "NDP 17 17 10 10 BQ 11 11 - - Green 4 4 5 5 Accuracy + 3.2%", "A random telephone survey with a three-day rolling sample comprised of 1,200 interviews.",
        "The margin of accuracy is ±2.9%, 19 times out of 20."].join("\n");
}

function createOlderPoll(end, citation, result = {}) {
    const parties = { "ca-lpc": 36, "ca-cpc": 32, "ca-ndp": 17, "ca-bq": 11, "ca-gpc": 4 };
    return { ...createPoll({ sample: null, marginOfError: 3.2, parties, ...result }, end, { url: citation, archive: null }), election: "ca-federal-39" };
}

test("a report from a past election can be used for two polls", async t => {
    const compare = setup(t, olderSource);
    const link = olderFolder + "a.pdf";
    const reports = { [link]: [createOlderReport(10)] };
    const polls = [createOlderPoll("2006-01-10", link), createOlderPoll("2006-01-08", link), createOlderPoll("2006-01-06", null)];
    const first = await compare(polls, reports);
    const getUsed = polls => polls.map(({ dates, results: [{ sample, marginOfError, parties }] }) => [dates.end, sample, marginOfError, parties["ca-cpc"]]);
    assert.deepEqual(getUsed(first.polls), [["2006-01-10", 1204, 2.9, 32], ["2006-01-08", null, null, 31]]);
    assert.deepEqual(first.reports.map(({ end, status, differences }) => [end, status, differences]),
        [["2006-01-10", "different", ["sample", "marginOfError"]], ["2006-01-08", "different", ["ca-lpc", "ca-cpc"]]]);
    assert.deepEqual((await compare(polls, reports)).downloads, []);
    // The other poll is only used when Wikipedia has it with this link
    const other = await setup(t, olderSource)([polls[0], createOlderPoll("2006-01-08", olderFolder + "b.pdf")], { ...reports, [olderFolder + "b.pdf"]: ["Something else"] });
    assert.deepEqual(getUsed(other.polls), [["2006-01-10", 1204, 2.9, 32]]);
    // Both can be missing from Wikipedia later
    assert.deepEqual(getUsed((await compare([polls[1]], reports)).polls), [["2006-01-08", null, null, 31]]);
});

test("more precise numbers on wikipedia are kept", async t => {
    const link = olderFolder + "a.pdf";
    const poll = createOlderPoll("2006-01-10", link, { parties: { "ca-lpc": 36.4, "ca-cpc": 33.4, "ca-ndp": 17, "ca-bq": 11, "ca-gpc": 4 } });
    const { polls } = await setup(t, olderSource)([poll], { [link]: [createOlderReport(10)] });
    // 36.4 is rounded to 36, but 33.4 isn't rounded to 32
    assert.deepEqual([polls[0].results[0].parties["ca-lpc"], polls[0].results[0].parties["ca-cpc"]], [null, 32]);
    assert.deepEqual(mergePolls([poll], polls).polls[0].results[0].parties, { ...poll.results[0].parties, "ca-cpc": 32 });
});

test("past elections never have alerts, and share a limit", async t => {
    const compare = setup(t, olderSource);
    const [a, b, c, d] = ["a", "b", "c", "d"].map(name => `${olderFolder}${name}.pdf`);
    const polls = [createOlderPoll("2006-01-12", a), createOlderPoll("2006-01-10", b), createOlderPoll("2006-01-08", c), createOlderPoll("2006-01-05", d)];
    // null is a temporary problem, and undefined is a dead link
    const reports = { [a]: null, [b]: undefined, [c]: ["Another layout"], [d]: [createOlderReport(5)] };
    const limit = { left: 3, time: 1000 };
    const first = await compare(polls, reports, limit);
    assert.deepEqual([first.downloads, first.alerts, limit.left], [[a, b, c], [], 0]);
    assert.deepEqual(first.reports.map(report => report.status).sort(), ["failed", "unreadable", "unreadable"]);
    assert.deepEqual((await compare(polls, reports, limit)).downloads, []); // Another election already used all of them
    // The one that failed waits for another day, and then it's the last one
    assert.deepEqual((await compare(polls, reports)).downloads, [d]);
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 86400000 });
    const reportE = `${olderFolder}e.pdf`;
    const next = await compare([...polls, createOlderPoll("2006-01-14", reportE)], { ...reports, [a]: [createOlderReport(12)], [reportE]: [createOlderReport(14)] });
    assert.deepEqual([next.downloads, next.polls.length], [[reportE, a], 3]);
    // Stops when there's no time left
    assert.deepEqual((await setup(t, olderSource)(polls, reports, { left: 5, time: 0 })).downloads, []);
});

test("only the downloads count for the time limit of past elections", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-22") });
    const limit = { left: 10, time: 1000 };
    const link = olderFolder + "a.pdf";
    assert.deepEqual((await setup(t, olderSource)([], {}, limit)).downloads, []);
    t.mock.timers.tick(5000); // Something else in the update was slow
    const reports = { get [link]() {
        t.mock.timers.tick(200);
        return [createOlderReport(10)];
    } };
    assert.deepEqual((await setup(t, olderSource)([createOlderPoll("2006-01-10", link)], reports, limit)).downloads, [link]);
    assert.ok(limit.time > 0 && limit.time < 1000, String(limit.time));
});

test("stops when the internet archive refuses a connection", async t => {
    const [a, b] = ["a", "b"].map(name => `${olderFolder}${name}.pdf`);
    const polls = [createOlderPoll("2006-01-12", a), createOlderPoll("2006-01-10", b)];
    const compare = setup(t, olderSource);
    const reports = { [a]: false, [b]: [createOlderReport(10)] };
    assert.deepEqual((await compare(polls, reports)).downloads, [a]);
    assert.deepEqual((await compare(polls, reports)).downloads, [b]); // The next update continues with the others
    // Other websites that are gone don't stop it
    const dead = "http://www.sesresearch.com/a.pdf";
    const other = await setup(t, olderSource)([createOlderPoll("2006-01-12", dead), polls[1]], { ...reports, [dead]: false });
    assert.deepEqual(other.downloads, [dead, b]);
});
