import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import { getSchemaErrors } from "../src/schemas.js";
import { nanos, parseReport } from "../src/sources/pollsters/nanos.js";
import { createPdf, createQuestionPages, createReport } from "./reports/reports.js";

const url = "https://nanos.co/wp-content/uploads/2026/12/Report-FOR-RELEASE.pdf";
const parties = { "ca-lpc": 40.1, "ca-cpc": 30.2, "ca-ndp": 15.3, "ca-bq": 7.4, "ca-gpc": 4.5, "ca-ppc": 2 };
const report = { end: "2026-12-11", methods: ["telephone"], sample: 1043, marginOfError: 3, parties, chart: parties };

test("a report is read from a pdf", async () => {
    assert.deepEqual(await nanos.parse(new Uint8Array(createPdf(createReport())), url), report);
});

async function readQuestions(options) {
    const file = new Uint8Array(createPdf(createReport({ text: createQuestionPages(options) })));
    const { questions, problems } = await nanos.parseQuestions([file], report);
    const getAnswers = topic => {
        const question = questions.find(question => question.topic === topic);
        return question?.answers.map(({ name, party }, i) => [name, party, question.groups[0].values[i]]);
    };
    return { questions, problems, getAnswers };
}

test("the other questions are read too", async () => {
    const { questions, problems, getAnswers } = await readQuestions();
    assert.deepEqual([questions.map(({ topic, unit, multiple }) => [topic, unit, multiple]), problems], [
        [["issues", "percent", false], ["preferred-pm", "percent", false], ["power-index", "index", true]], []
    ]);
    questions.forEach(question => assert.deepEqual(getSchemaErrors("data/poll#/definitions/question", question), []));
    assert.deepEqual(questions[0].groups, [{ type: "all", name: "Total", region: null, sample: 1043, weighted: null,
        values: [20, 18, 16.5, 9, 7, 6, 5, 4, 3, 2.5] }]); // Never the ones from 4 weeks ago
    assert.deepEqual(getAnswers("issues").slice(0, 3), [["Jobs", null, 20], ["Inflation", null, 18], ["Trump/US Relations", null, 16.5]]);
    assert.deepEqual(getAnswers("preferred-pm"), [["Carney", "ca-lpc", 50.1], ["Poilievre", "ca-cpc", 25.2], ["Lewis", "ca-ndp", 5.3],
        ["Blanchet", "ca-bq", 3], ["May", "ca-gpc", 2.1], ["Bernier", "ca-ppc", 1.1], ["Unsure", null, 13.2]]);
    // This chart has the Greens before the Bloc
    assert.deepEqual(getAnswers("power-index").map(([, party, value]) => [party, value]), [["ca-lpc", 60.1], ["ca-cpc", 45.2],
        ["ca-ndp", 35.3], ["ca-bq", 34.5], ["ca-gpc", 28.4], ["ca-ppc", 21.6]]);
});

test("a question that can't be right is left out, without the other ones", async () => {
    const topics = async options => (await readQuestions(options)).questions.map(({ topic }) => topic);
    assert.deepEqual(await topics({ issues: [20, 18, 19, 9, 7, 6, 5, 4, 3, 2] }), ["preferred-pm", "power-index"]); // Not sorted
    assert.deepEqual(await topics({ leaders: [50.1, 25.2, 5.3, 3, 2.1, 1.1, 23.2] }), ["issues", "power-index"]); // More than 100%
    assert.deepEqual((await nanos.parseQuestions([new Uint8Array(createPdf(createReport()))], report)).questions, []);
});

test("the results are found using the names of the parties, in any order", () => {
    const pages = createReport();
    pages[1] = "The latest Nanos federal ballot tracking has the Liberals at 40.1 per cent, the Conservatives at 30.2, the " +
        "NDP at 15.3, the Greens at 4.5, the Bloc at 7.4 and the People's Party at 2.0. On preferred prime minister, the " +
        "leader of the Liberals at 50.0 per cent.";
    assert.deepEqual(parseReport(pages, url), report);
});

test("the reports from after the 2025 election are read too", () => {
    const pages = createReport({ methods: "hybrid telephone and online random" });
    pages[1] = "The latest Nanos federal ballot tracking has the Liberals at 40.1 per cent, followed by the Conservatives " +
        "at 30.2 per cent, the NDP at 15.3 per cent, the BQ at 7.4 per cent, the Greens at 4.5 per cent and the People’s " +
        "Party of Canada (PPC) at 2.0 per cent. Accessible Voters";
    assert.deepEqual(parseReport(pages, url), { ...report, methods: ["telephone", "online"] });
});

test("fails if a party is missing, there twice, or if the numbers can't be right", () => {
    const edit = (from, to) => () => parseReport(createReport().map(page => page.replace(from, to)), url);
    assert.throws(edit("the NDP at", "others at"), /ca-ndp, but found 0/);
    assert.throws(edit("the NDP at", "the Bloc at"), /ca-ndp, but found 0/);
    assert.throws(edit("has the Liberals at", "has the NDP at 1.0, the Liberals at"), /ca-ndp, but found 2/);
    assert.throws(edit("Liberals at 40.1", "Liberals at 20.1"), /don't add up/);
    assert.throws(edit("ballot tracking", "tracking"), /find the results/);
    assert.throws(edit("accurate", "about"), /find the date/);
});

test("the chart is only used if it has a number for every party", () => {
    const getChart = chart => parseReport(createReport({ chart }), url).chart;
    assert.deepEqual(getChart([40.1, 30.2, 30.2, 15.3, 7.4, 4.5, 2]), parties); // The same label can be there twice
    assert.equal(getChart([40.1, 30.2, 15.3, 7.4, 2]), null);
});

test("the year comes from when the report was uploaded if it isn't mentioned", () => {
    const getEnd = (date, folder) => parseReport(createReport({ date }), url.replace("2026/12", folder)).end;
    assert.equal(getEnd("August 28", "2026/08"), "2026-08-28");
    assert.equal(getEnd("August 28", "2026/09"), "2026-08-28");
    assert.equal(getEnd("December 25", "2027/01"), "2026-12-25");
    assert.equal(getEnd("December 25, 2026", "2027/01"), "2026-12-25");
});

test("only national reports that nanos links to are used", async t => {
    const folder = "https://nanos.co/wp-content/uploads/2026/08/";
    const links = [
        "https://nanosresearch.sharepoint.com/table", folder + "b.pdf", folder + "b.pdf", "https://example.com/c.pdf",
        folder + "Special-Quebec.pdf", folder + "a-CONVENTION.pdf", folder + "a.pdf"
    ];
    const mock = links => t.mock.method(axios, "get", async () => ({
        data: links.map(link => ({ content: { rendered: `<p><a href="${link}">here</a></p>` } }))
    }));
    const source = { url: "https://nanos.co/" };
    mock(links);
    assert.deepEqual(await nanos.getReports(source), [folder + "b.pdf", folder + "a.pdf"]);
    // Otherwise nobody would notice that they moved
    mock(links.slice(0, 1));
    await assert.rejects(nanos.getReports(source), /No reports found/);
});
