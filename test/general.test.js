import test from "node:test";
import assert from "node:assert/strict";
import { getAnyText, getLinkedPdfs, mentionsDay, mentionsNumber, mentionsResult, mentionsTogether, readAny } from "../src/sources/pollsters/general.js";

// Made up numbers, since the real reports are copyrighted
const canada = ["ca-lpc", "ca-cpc", "ca-ndp", "ca-bq", "ca-gpc", "ca-ppc"];
const ireland = ["ie-ff", "ie-fg", "ie-sf", "ie-sd", "ie-lab", "ie-gp", "ie-pbps", "ie-aon", "ie-ii"];
const read = (text, { parties = canada, country = "ca", url } = {}) => readAny(text.replace(/\s+/g, " "), { parties, country, url });

test("reads an article, without the results of a region or another question", () => {
    const report = read(`A new poll was conducted from May 3 to 6, 2019. In Quebec, the Liberals are at 35%, the Conservatives at 20%,
        the NDP at 9%, and the Bloc at 29%. Nationally, 34% of decided voters would vote Liberal, 33% would vote Conservative, 16% would
        support the NDP, 11% the Green Party, and the BQ is at 21% in Quebec. The Liberals lead the Conservatives as the best Prime
        Minister, 41% to 30%. The survey of 1,512 Canadians has a margin of error of plus or minus 2.5 percentage points.`);
    assert.deepEqual(report.parties, { "ca-lpc": 34, "ca-cpc": 33, "ca-ndp": 16, "ca-gpc": 11 });
    assert.deepEqual([report.end, report.sample, report.marginOfError], ["2019-05-06", 1512, 2.5]);
});

test("uses the decided voters when a table also has everyone", () => {
    const all = "LPC CPC NDP GPC BQ Other Undecided Region Canada 28% 24% 13% 4% 5% 1% 25%";
    const decided = "Committed Voters Only LPC CPC NDP GPC BQ Other Region Canada 37% 32% 17% 5% 7% 1% BC 30% 34% 25% 10% 0% 1%";
    const report = read(`All Voters ${all} ${decided}`);
    assert.deepEqual(report.parties, { "ca-lpc": 37, "ca-cpc": 32, "ca-ndp": 17, "ca-gpc": 5, "ca-bq": 7 });
    assert.ok(report.groups.some(group => group["ca-lpc"] === 30 && group["ca-gpc"] === 10)); // BC
    assert.deepEqual(read(`Party All Voters Decided Liberal 30.1% 40.2% Conservative 25.3% 33.7% NDP 12.0% 16.0% Bloc Québécois
        4.5% 6.0% Green 3.0% 4.1% Undecided 25.1%`).parties, { "ca-lpc": 40.2, "ca-cpc": 33.7, "ca-ndp": 16, "ca-bq": 6, "ca-gpc": 4.1 });
});

test("reads the columns of a table with a region in each of them", () => {
    const { groups } = read(`Total BC AB ON QC Liberal 210 40 12 90 68 38% 31% 22% 43% 36% Conservative 180 45 60 70 24 32% 34% 58% 36% 16%
        NDP 90 30 9 30 15 16% 24% 12% 17% 11% Bloc 50 - - - 50 8% - - - 31%`);
    assert.ok(groups.some(group => group["ca-lpc"] === 36 && group["ca-cpc"] === 16 && group["ca-bq"] === 31));
    assert.ok(groups.some(group => group["ca-lpc"] === 22 && group["ca-cpc"] === 58 && !("ca-bq" in group)));
});

test("reads french, with the older parties", () => {
    const report = read(`Le sondage a été réalisé du 3 au 7 mai 1998 auprès de 1 004 personnes. Le Parti libéral 45,5% Le Bloc québécois 38,1%
        Le Parti conservateur 11,2% Le Nouveau Parti démocratique 3,1% La marge d'erreur est de plus ou moins 3,1 %.`,
    { parties: ["ca-lpc", "ca-bq", "ca-pc", "ca-ndp"] });
    assert.deepEqual(report, { ...report, end: "1998-05-07", sample: 1004, marginOfError: 3.1 });
    assert.deepEqual(report.parties, { "ca-lpc": 45.5, "ca-bq": 38.1, "ca-pc": 11.2, "ca-ndp": 3.1 });
    assert.deepEqual(read("Liberals 48% Reform 19% PC 17% NDP 10%", { parties: ["ca-lpc", "ca-ca", "ca-pc", "ca-ndp"] }).parties,
        { "ca-lpc": 48, "ca-ca": 19, "ca-pc": 17, "ca-ndp": 10 });
});

test("reads irish articles, where the changes are between the results", () => {
    const report = read(`Sinn Féin remains the most popular party. The party is up two points to 31%, while Fine Gael is unchanged on 22% and
        Fianna Fáil is down one point to 17%. Independents are on 12%, the Social Democrats are on 6%, Labour is on 4% and the Green Party
        is on 3%. The poll was carried out between 4 October and 9 October among 1,021 adults.`,
    { parties: ireland, country: "ie", url: "https://example.com/news/2023/1014/poll/" });
    assert.deepEqual(report.parties, { "ie-sf": 31, "ie-fg": 22, "ie-ff": 17, "ie-sd": 6, "ie-lab": 4, "ie-gp": 3 });
    assert.deepEqual([report.end, report.sample], ["2023-10-09", 1021]); // The year is from the url
});

test("finds days and numbers anywhere in a text", () => {
    for (const text of ["May 3-6, 2019", "May 6th", "6 May 2019", "le 6 mai", "2019-05-06", "the 6th of May", "May 2nd, 4th and 6th"]) {
        assert.ok(mentionsDay(text, "2019-05-06"), text);
    }
    for (const text of ["May 16", "May 3-16", "6 March", "May 60", "2019-05-16"]) {
        assert.ok(!mentionsDay(text, "2019-05-06"), text);
    }
    assert.ok(["n=1,500", "1500 people", "1 500 personnes"].every(text => mentionsNumber(text, 1500)));
    assert.ok(["11,500", "1500.5", "15000"].every(text => !mentionsNumber(text, 1500)));
    assert.ok(mentionsNumber("2.0 %", 2) && !mentionsNumber("2.05 %", 2));
    assert.ok(mentionsNumber("± 3,1 %", 3.1) && !mentionsNumber("13.1", 3.1));
});

test("finds the pdfs of a page on the same website", () => {
    const page = Buffer.from(`<a href="/files/tables.pdf">a</a><a href="https://www.example.com/files/tables.pdf">b</a><a href="b.html">c</a>
        <a href="https://example.com/questionnaire.pdf">d</a><a href="https://other.com/e.pdf">e</a><iframe src="chart.pdf"></iframe>`);
    assert.deepEqual(getLinkedPdfs(page, "https://www.example.com/polls/"),
        ["https://www.example.com/files/tables.pdf", "https://www.example.com/polls/chart.pdf"]);
    assert.deepEqual(getLinkedPdfs(Buffer.from("%PDF-1.4"), "https://www.example.com/a.pdf"), []);
});

test("finds numbers that need more understanding of the sentence", () => {
    const text = "Labour and the Social Democrats are down one point, to 5% and 3% respectively. Sinn Féin is down 1 to 19%.";
    const mentions = (id, number) => mentionsResult(text, id, value => value === number, ireland);
    assert.ok(mentions("ie-lab", 5) && mentions("ie-sd", 3) && mentions("ie-sf", 19));
    assert.ok(!mentions("ie-lab", 19) && !mentions("ie-sf", 18));
});

test("finds charts that have the names somewhere else", () => {
    const isSame = (a, b) => a === b;
    const values = [34, 40, 12, 3, 7, 2];
    for (const text of ["Decided vote 40% 34% 12% 7% 3% 2% 1% Liberal", "40%34% 12%7% 3%2%", "400 40% 340 34% 120 12% 70 7% 30 3% 20 2%", "40 34 12 7 3 2"]) {
        assert.ok(mentionsTogether(text, values, isSame), text);
    }
    for (const text of ["40% 34% 12% 7% 3% Liberal 2%", "40% 34% 12% 7% 3% 1%", "40% 9% 34% 8% 12% 6% 7% 5% 3% 4% 2%", "140 34 12 7 3 2"]) {
        assert.ok(!mentionsTogether(text, values, isSame), text);
    }
});

test("reads numbers that newspapers write as words", async () => {
    assert.equal(await getAnyText(Buffer.from("<p>Nine per cent, and two people. A margin of three percentage points</p>")),
        "9 per cent, and two people. A margin of 3 percentage points");
});

test("leaves out rounded and weighted sample sizes", () => {
    assert.equal(read("A poll of almost 1,000 voters.").sample, null);
    assert.equal(read("It had a weighted sample size of 2,400. The poll surveyed 2,806 Canadians.").sample, 2806);
});
