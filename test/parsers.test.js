import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { handlers } from "../src/compare.js";
import { findAfter, readEnd, readSample, readSentences, readTable } from "../src/sources/pollsters/reading.js";
import { createPdf } from "./reports/reports.js";

// These have the same layouts as the real reports, which are copyrighted. So the numbers are made up
const filler = "This is only here since a report without much text only has images. ".repeat(6);
const page = (article, attributes = "") => Buffer.from(`<html><head><style>Liberals 99%</style></head><body><nav>Liberals 98%
    Conservatives 1%</nav><${attributes || "article"}>${filler}${article}</div></article></main></body></html>`);
const pdf = (...pages) => createPdf([filler, ...pages]);
const parties = (lpc, cpc, bq, ndp, gpc, ppc) => Object.fromEntries(Object.entries({
    "ca-lpc": lpc, "ca-cpc": cpc, "ca-bq": bq, "ca-ndp": ndp, "ca-gpc": gpc, "ca-ppc": ppc
}).filter(([, value]) => value !== undefined));

async function assertReport(id, file, expected) {
    const { end, sample, marginOfError, parties } = await handlers[id].parse(new Uint8Array(file), "");
    assert.deepEqual({ end, sample, marginOfError, parties }, { end: null, sample: null, marginOfError: null, ...expected });
}

test("abacus data", () => assertReport("abacus-data", page(`<h2>Vote</h2><p>If an election were held today, <b>41%</b> of
    committed voters would support the Liberal Party, down two points, followed by 33% for the Conservatives. The NDP is up
    2 points to 12%, the Bloc Québécois is at 7%, and the Greens and People&#8217;s Party are both at 3%. Among those certain to
    vote, the Liberals are at 45%.</p><p>The survey was conducted with 1,600 Canadians from October 30 to November 4, 2026. The
    margin of error for a comparable probability-based random sample of the same size is +/- 2.45%, 19 times out of 20.</p>`),
{ end: "2026-11-04", sample: 1600, marginOfError: 2.45, parties: parties(41, 33, 7, 12, 3, 3) }));

test("angus reid", async () => {
    await assertReport("angus-reid", page(`<p>Two-in-five (41%) Canadians would vote Liberal; 35 per cent say they would vote for
        the Conservatives. Support for the NDP (11%) and Bloc Québécois (7%) is steady.</p><p>METHODOLOGY The Angus Reid Institute
        conducted an online survey from Sept. 2- 7, 2026, among a randomized sample of 2,400 Canadian adults. A probability sample
        would carry a margin of error of +/- 2 percentage points.</p>`, 'div class="elementor-widget-theme-post-content"'),
    { end: "2026-09-07", sample: 2400, marginOfError: 2, parties: parties(41, 35, 7, 11) });
    await assertReport("angus-reid", pdf(`Conservative Party of Canada 20% 30%\nLiberal Party of Canada 30% 20%
Unweighted sample size 2400 300`, `Conservative Party of Canada 35% 30%\nLiberal Party of Canada 41% 20%
New Democratic Party of Canada [NDP] 11% 9%\nBloc Québécois 7% 28%`), { sample: 2400, parties: parties(41, 35, 7, 11) });
});

test("ekos", async () => {
    await assertReport("ekos", page(`<p>[Ottawa – December 8, 2026] At 43.5 points, the Liberals maintain a lead. The Conservatives are
        down nearly 15 points and are at 27.5 per cent. The NDP, at 15.5 per cent, has gained 10 points. Notably, 11 per cent of
        Conservatives are unsure.</p><p>The field dates for this survey are November 13-December 2, 2026. In total, a random sample
        of 2,400 Canadians responded. The margin of error associated with the total sample is +/- 2.0 percentage points.</p>`),
    { end: "2026-12-02", sample: 2400, marginOfError: 2, parties: parties(43.5, 27.5, undefined, 15.5) });
    // Has the dates of two surveys
    await assertReport("ekos", page(`<p>The field dates for the first survey are September 5-22, 2025. The field dates for the second
        survey are January 8-14, 2026. A random sample of 1,000 Canadians</p>`), { sample: 1000, parties: {} });
});

test("innovative research", () => assertReport("innovative-research", pdf(`Field Dates: June 05th to June 30th, 2025
Among decided voters, the Liberals sit at 42%, the Conservatives at 38%, and the NDP at 8%. Liberals had 44%.
Sample Size: n=2,400 Canadian citizens, 18 years or older. Weighted to n=2,000.
Sample Size: n=400 Canadian citizens who are residents of Alberta`),
{ end: "2025-06-30", sample: 2400, parties: parties(42, 38, undefined, 8) }));

test("ipsos", () => assertReport("ipsos", page(`<p>Half For (50%) and Against (50%). If another federal election were held tomorrow, the
    Liberal party (42%, +1 pt vs. March 2026) would have a larger lead over the Conservatives (35%, -3 pts vs. March). Still lagging
    behind is the NDP (9%, +1 pt). The Bloc Québécois would garner 8% (+2 pts), 31% in Quebec, while the Green party would receive 3%
    and the PPC 2%.</p><p>An Ipsos poll conducted between April 2 and 7, 2026, on behalf of a client. For this survey, a sample of
    1,000 Canadians was interviewed. The poll is accurate to within ± 3.8 percentage points.</p>`, "main"),
{ end: "2026-04-07", sample: 1000, marginOfError: 3.8, parties: parties(42, 35, 8, 9, 3, 2) }));

test("leger", async () => {
    await assertReport("leger", page(`<p>Among decided voters, 45% would vote for the Liberal Party of Canada, compared to 35% for the
        Conservative Party. The Bloc and the NDP each stand at 7%, and the Green Party at 4%.</p><p>This online survey was conducted
        from October 9 to 12, 2026, among 1,500 Canadians. A probability sample would have a margin of error of ±2.53%.</p>`),
    { end: "2026-10-12", sample: 1500, marginOfError: 2.53, parties: parties(45, 35, 7, 7, 4) });
    // The first column is for everyone
    await assertReport("leger", pdf(`(Canadian sample: n= 1,500) margin of error no greater than ±2.53%, (19 times out of 20)
When Data collection from November 13th to November 16th, 2026.
Unweighted n= 1,500 1,300 80 … Mark Carney’s Liberal Party of Canada 40% 45% 51%
...Pierre Poilievre’s Conservative Party of Canada 31% 35% 41%\n... Bloc Québécois 5% 7% -
... Avi Lewis’ New Democratic Party of Canada 6% 7% 4%\n... Elizabeth May’s Green Party of Canada 3% 4% 3%`
        .replaceAll("’", "'").replaceAll("…", "\x85")),
    { end: "2026-11-16", sample: 1500, marginOfError: 2.53, parties: parties(45, 35, 7, 7, 4) });
});

test("liaison strategies", async () => {
    const details = `Liaison surveyed a random sample of 1,000 Canadians from December 26, 2025 to January 3, 2026, using IVR.
For the total sample, the margin of error is ±3.1 percentage points\n`;
    const id = "liaison-strategies";
    // The chart with undecided voters is first
    await assertReport(id, pdf(`${details}which party would you vote for?\nLiberal 36% Conservative 28% NDP 9% Undecided 18%
National Survey\nwhich party would you vote for?\n0 5 10 15 20% Apr Liberal 43% Conservative 34% NDP 12%
Bloc Québécois 6% Green 2% People's Party 2% Other 1%\nNational Survey`),
    { end: "2026-01-03", sample: 1000, marginOfError: 3.1, parties: parties(43, 34, 6, 12, 2, 2) });
    await assertReport(id, page(`<p>The Liberals are leading the Conservatives by 9 points, while the NDP has edged up to 12%. The
        Liberals are at 43%, followed by the Conservatives at 34%, down one, and the NDP at 12%.</p><p>${details}</p>`),
    { end: "2026-01-03", sample: 1000, marginOfError: 3.1, parties: parties(43, 34, undefined, 12) });
    assert.equal(await handlers[id].parse(new Uint8Array(createPdf(["National Survey"])), ""), null); // Only images
});

test("mainstreet research", async () => {
    const details = `a survey conducted from Thursday, August 28th to Monday, September 1st, 2025, among a sample of 1000 adults.
The margin of error for the poll is +/- 3.1%\n(decided and leaning voters)Decided And Leaning Voters
42 % 40 % 8 % 6 % 2 % 1 % 1 % Response Liberal, Carney Conservative, Poilievre NDP, Davies Bloc, Blanchet Green, May People's, Bernier
Region Total Male\n`;
    const expected = { end: "2025-09-01", sample: 1000, marginOfError: 3.1 };
    await assertReport("mainstreet-research", pdf(`${details}Liberal, Carney - -\nConservative, Poilievre - -`),
        { ...expected, parties: parties(42, 40, 6, 8, 2, 1) });
    await assertReport("mainstreet-research", pdf(`${details}Liberal, Carney 42.3% 35.3%\nConservative, Poilievre 40.4% 47%`),
        { ...expected, parties: parties(42.3, 40.4) });
});

test("pallas data", () => assertReport("pallas-data", page(`<p>Among decided and leaning voters, the Liberals have 42% (-1%), while the
    Conservatives have 36% (-1%). The NDP has 11% (+3%), while the Greens have 3%.</p><p>The analysis is based on results of a survey
    conducted on July 29th-August 1st, 2025 among a sample of 1,200 adults. The margin of error is +/- 2.8%.</p>`,
'div class="elementor-widget-theme-post-content"'),
{ end: "2025-08-01", sample: 1200, marginOfError: 2.8, parties: parties(42, 36, undefined, 11, 3) }));

test("pollara", () => assertReport("pollara", pdf(`Unweighted Total 4000 2000\nThe Liberal Party, led by Mark Carney 37% 38%
The Conservative Party, led by Pierre Poilievre 26% 29%\n(Decided Vote) Unweighted Total 3500 1700
The Liberal Party, led by Mark Carney 46% 47%\nThe Conservative Party, led by Pierre Poilievre 35% 37%
The NDP, led by Avi Lewis 8% 7%`), { sample: 4000, parties: parties(46, 35, undefined, 8) }));

test("red c", () => assertReport("red-c", pdf(`RED C interviewed a random sample of 1,000 adults aged 18+ online between 20th – 26th November 2026.
With change vs. Last Poll October 2026\nFianna Fáil 16% =\nFine Gael 18% +2\nIndependents 13%\nSinn Féin 22% =\nSocial Democrats 9% +1
Other Party <1% -1\nIndependent Ireland 5% -3\nGreen Party 4% +1\nLabour 4% =\nAontú 6% =`), {
    end: "2026-11-26", sample: 1000,
    parties: { "ie-ff": 16, "ie-fg": 18, "ie-sf": 22, "ie-sd": 9, "ie-lab": 4, "ie-gp": 4, "ie-aon": 6, "ie-ii": 5 }
}));

test("research co.", async () => {
    await assertReport("research-co", page(`<p>In the online survey, 45% of decided voters would support the Liberal candidate, down four
        points. The Conservative Party is second with 33% (+1), followed by the New Democratic Party (NDP) with 9% (+2), the Bloc
        Québécois with 7% (=).</p><p>Results are based on an online survey conducted from February 4 to February 6, 2026, among a
        representative sample of 1,000 adults in Canada. The margin of error is +/- 3.1 percentage points.</p>`),
    { end: "2026-02-06", sample: 1000, marginOfError: 3.1, parties: parties(45, 33, 7, 9) });
    await assertReport("research-co", pdf("Liberal Party 40% 50%\nDecided Voters Liberal Party 45% 50%\nConservative Party 33% 28%"),
        { parties: parties(45, 33) });
});

test("spark advocacy", () => assertReport("spark-advocacy", page(`<p>Our latest polling (Sample 4000, online, April 4-8) finds the Liberals
    (44%) ahead of the Conservatives (33%).</p>`), { sample: 4000, parties: parties(44, 33) }));

test("reports that can't be read throw an error", async () => {
    await assert.rejects(handlers["abacus-data"].parse(new Uint8Array(page("Another layout")), ""), /Couldn't find the results/);
    await assert.rejects(handlers["research-co"].parse(new Uint8Array(
        pdf("Decided Voters Liberal Party 80% 1%\nConservative Party 33% 1%")), ""), /don't add up/);
});

test("a margin of error that's too small isn't compared", () => assertReport("pallas-data", page(`<p>The Liberals have 42% and the
    Conservatives 36%, among a sample of 1,000 adults. The margin of error is +/- 1.3%.</p>`, 'div class="available-content"'),
{ sample: 1000, parties: parties(42, 36) }));

test("sentences only use results that belong to a party", () => {
    const read = text => Object.values(readSentences(text));
    assert.deepEqual(read("The Liberals lead the Conservatives, 42% to 38%."), [42, 38]);
    assert.deepEqual(read("The Liberals and Conservatives are tied at 41%, and the NDP is at 7%."), [41, 41, 7]);
    // It isn't clear whose number that is
    assert.deepEqual(read("The Liberals and Conservatives have a 41% chance."), []);
    assert.deepEqual(read("40% of Liberals and 30% of Conservatives agree. Liberal voters 80%, Conservative voters 70%."), []);
    assert.deepEqual(read("In Ontario, the Liberals are at 48% and the Conservatives at 39%."), []);
    assert.deepEqual(read(`Liberals ${"1% 2% 3% ".repeat(5)} Conservatives 4%.`), []); // A chart
    assert.deepEqual(read("The Liberals have 42%, the Conservatives 38%. That's close. The NDP has 8%. In Quebec, the Bloc has 30%."), [42, 38, 8]);
});

test("details are only used if they're clear", () => {
    assert.equal(readEnd("May 17-30, 2026"), "2026-05-30");
    assert.equal(readEnd("May 23rd-24th, 20026"), null);
    assert.equal(readEnd("April 4-8"), null);
    assert.equal(readSample("48% of 1,234 people"), 1234);
    assert.equal(findAfter("a sample of 1,000, or a sample of 2,000", /sample of /g, readSample, 8), null);
    assert.deepEqual(readTable("Liberal 42% Conservative - NDP 8%"), {});
});

test("only the reports of the pollster are used", () => {
    for (const { pollster } of JSON.parse(fs.readFileSync("config/ca/sources.json")).sources.pollsters) {
        for (const url of ["https://example.com/a.pdf", "https://www.cbc.ca/news/poll", "https://338canada.com/a.htm"]) {
            assert.equal(handlers[pollster].isReport(url), false, pollster);
        }
    }
    assert.ok(handlers["leger"].isReport("https://documents.leger360.com/hubfs/a.pdf"));
    assert.ok(handlers["liaison-strategies"].isReport("https://storage.ghost.io/c/5a/a.pdf?ref=press.liaisonstrategies.ca"));
    assert.ok(!handlers["red-c"].isReport("https://www.businesspost.ie/politics/red-c-poll/"));
});
