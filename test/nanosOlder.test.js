import test from "node:test";
import assert from "node:assert/strict";
import { nanos } from "../src/sources/pollsters/nanos.js";
import { parseOlderReport } from "../src/sources/pollsters/nanosOlder.js";
import { createPdf } from "./reports/reports.js";

// Made up, but in the same format as the real reports
const daily = "Undecided: 21% FIRST RANKED BALLOT (N=1,204 Canadians, 960 decided voters) 11% 30% 15% Daily Election Update January 4, 2006 " +
    "REGIONAL BALLOTS Canada Atlantic Canada Quebec Ontario Western Canada Dec 30 Jan 3 Dec 30 Jan 3 Dec 30 Jan 3 Dec 30 Jan 3 Dec 30 Jan 3 " +
    "% % % % % % % % % % Liberal 41 38 55 50 32 32 48 48 37 34 Conservative 26 31 30 36 9 10 28 32 34 41 NDP 18 16 10 11 7 8 20 16 25 21 " +
    "BQ 11 11 - - 50 48 - - - - Green 4 4 5 4 1 2 5 4 5 5 Accuracy + 3.2% + 3.2% Undecided 20 20 Methodology A national random telephone survey is " +
    "conducted nightly. The figures are based on a three-day rolling sample comprised of 1,200 interviews. The margin of accuracy is ±2.9%, 19 times out of 20.";
const monthly = "National Ballot 4.0% 49.0% It was completed between April 30th and May 3rd , 2010. The statistics of a random sample of 1,003 " +
    "respondents are accurate to within 3.1 percentage points. For 780 committed voters, it is accurate to within 3.6 percentage points. " +
    "May 6, 2010 REGIONAL BALLOT Committed Voters (%)** Canada Atlantic Canada* Quebec 2010-05 2010-03 2010-05 2010-03 2010-05 2010-03 " +
    "(n=780) (n=804) (n=73) (n=88) (n=198) (n=197) % % % % % % Conservative 37.1 34.7 38.4 25.0 23.5 21.8 Liberal 33.3 34.6 43.7 42.0 26.7 31.0 " +
    "NDP 16.2 17.8 17.9 29.5 11.6 11.7 BQ 9.6 7.7 - - 37.9 31.5 Green* 3.8 5.2 - 3.5 0.3 4.0 Margin of error ±3.5 ±3.5";
const weekly = "Weekly Tracking, ending January 6th, 2017 (released January 10th, 2017) Ballot – The latest ballot tracking has the Liberals with 43.1 per " +
    "cent followed by the Conservatives at 28.4 per cent, the NDP at 16.2 per cent, the Greens at 5.4 per cent and the BQ at 5.2 per cent. Accessible " +
    "Voters – 59.5% would consider the Liberals. The margin of error for a survey of 1,000 respondents is ±3.1 percentage points. Data Summary " +
    "Ballot This week Last week 12 Month High 12 Month Low Liberal 43.1% 45.0% 50.1% 40.0% Conservative 28.4% 27.1% 31.0% 25.0% NDP 16.2% 15.0% " +
    "17.0% 11.0% Bloc 5.2% 5.0% 7.0% 3.0% Green 5.4% 5.5% 7.0% 3.0% Preferred Prime Minister This week Trudeau 49.0% 50.0% Party Consider Liberal 59.5%";
const campaign = "LPC 42.1, CPC 38.0 (Tracking ending April 5, 2025) Nanos Ballot – by region Question: Source: Nanos Research tracking survey, April 3 to 5, " +
    "2025, n=1,270, accurate 2.8 percentage points plus or minus Canada (n=1,150) Atlantic (n=106) Liberal Party of Canada 42.1% 48.6% Conservative Party " +
    "of Canada 38.0% 40.4% Bloc Québécois 6.2% 0.0% New Democratic Party 8.5% 10.9% Green Party of Canada 2.9% 0.0% People’s Party of Canada 2.0% 0.0% " +
    "Other 0.3% 0.0% Ballot – by age and gender Liberal Party of Canada 42.1% 37.8%";
const getValues = ({ parties }) => ["ca-lpc", "ca-cpc", "ca-ndp", "ca-bq", "ca-gpc", "ca-ppc"].map(id => parties[id]);

test("the daily reports have two polls, and the dates are in the table", () => {
    const report = parseOlderReport(daily);
    assert.deepEqual([report.end, report.sample, report.marginOfError, report.methods], ["2006-01-03", 1204, 2.9, ["telephone"]]);
    assert.deepEqual(getValues(report), [38, 31, 16, 11, 4, undefined]);
    // Never the day that it was published, or the sample size of the other poll
    assert.deepEqual(report.earlier.map(poll => [poll.end, poll.sample, ...getValues(poll)]), [["2005-12-30", null, 41, 26, 18, 11, 4, undefined]]);
    // They didn't change the margin of error when they interviewed more people
    const larger = parseOlderReport(daily.replace("1,204", "1,301"));
    assert.deepEqual([larger.sample, larger.marginOfError], [1301, null]);
});

test("the newest poll can also be in the first column", () => {
    const report = parseOlderReport(monthly);
    assert.deepEqual([report.end, report.sample, report.marginOfError, report.rolling, report.earlier], ["2010-05-03", 1003, 3.1, null, undefined]);
    assert.deepEqual(getValues(report), [33.3, 37.1, 16.2, 9.6, 3.8, undefined]);
    const swapped = parseOlderReport(monthly.replaceAll("2010-05 2010-03", "2010-03 2010-05"));
    assert.deepEqual(getValues(swapped), [34.6, 34.7, 17.8, 7.7, 5.2, undefined]);
});

test("the weekly reports are read from the newest column", () => {
    const report = parseOlderReport(weekly);
    assert.deepEqual([report.end, report.rolling, getValues(report)], ["2017-01-06", { new: 1, of: 4 }, [43.1, 28.4, 16.2, 5.2, 5.4, undefined]]);
    assert.deepEqual([report.sample, report.marginOfError], [null, null]); // That's how many they always want to interview
    assert.deepEqual(report.chart, report.parties);
    // The text has another number
    assert.equal(parseOlderReport(weekly.replace("Greens at 5.4", "Greens at 4.5")).chart["ca-gpc"], null);
    // Since 2021, the table is only for subscribers
    const empty = weekly.replace(/Low Liberal.*?Preferred/, "Low Liberal Available to Subscribers through our Data Portals Conservative NDP Bloc Green Preferred")
        .replace("Liberals with", "Liberals at");
    assert.deepEqual(getValues(parseOlderReport(empty)), getValues(report));
});

test("the reports from a campaign are read, except for the last one", () => {
    const report = parseOlderReport(campaign);
    assert.deepEqual([report.end, report.sample, report.marginOfError, getValues(report)], ["2025-04-05", 1270, 2.8, [42.1, 38, 8.5, 6.2, 2.9, 2]]);
    assert.throws(() => parseOlderReport(campaign.replace("April 3 to 5", "April 3 to 6")), /two different dates/);
    for (const text of ["ELXN Call One Day Sample, n=863", "Party Saturday 19th Only Sunday 20th Only"]) {
        assert.throws(() => parseOlderReport(`${campaign} ${text}`), /more than one result/);
    }
});

test("the results of each region are read", () => {
    const getRegions = ({ regions }) => regions.map(({ region, sample, parties }) => [region, sample, parties["ca-lpc"], parties["ca-bq"]]);
    const report = parseOlderReport(daily);
    assert.deepEqual(getRegions(report), [["ca-atlantic", null, 50, undefined], ["ca-qc", null, 32, 48], ["ca-on", null, 48, undefined], ["ca-west", null, 34, undefined]]);
    assert.deepEqual(getRegions(report.earlier[0]).map(([, , liberal]) => liberal), [55, 32, 48, 37]);
    // The newest poll is in the first column
    assert.deepEqual(getRegions(parseOlderReport(monthly)), [["ca-atlantic", 73, 43.7, undefined], ["ca-qc", 198, 26.7, 37.9]]);
    // Left out if it doesn't add up. The Conservatives can't be at 3.5
    assert.deepEqual(getRegions(parseOlderReport(monthly.replace("23.5 21.8", "3.5 21.8"))), [["ca-atlantic", 73, 43.7, undefined]]);
    // Without one of the numbers, we don't know which region it's for
    assert.deepEqual(getRegions(parseOlderReport(monthly.replace("26.7 31.0", "26.7"))), []);

    const regional = campaign.replace("Atlantic (n=106)", "Atlantic (n=106) Quebec (n=250)").replace(/Liberal Party.*?Ballot/, "Liberal Party of Canada 42.1% 48.6% 40.0% " +
        "Conservative Party of Canada 38.0% 40.4% 22.0% Bloc Québécois 6.2% 0.0% 28.0% New Democratic Party 8.5% 10.9% 5.0% Green Party of Canada 2.9% 0.0% 3.0% " +
        "People’s Party of Canada 2.0% 0.0% 2.0% Other 0.3% 0.0% 0.0% Ballot");
    const expected = [["ca-atlantic", 106, 48.6, 0], ["ca-qc", 250, 40, 28]];
    assert.deepEqual(getRegions(parseOlderReport(regional)), expected);
    // One report from 2019 has these with the ages, and another table with everyone who's undecided
    const getTable = undecided => "Atlantic Quebec Ontario Prairies British Columbia Male Female 18 to 29 60 plus Unwgt N 1085 106 262 328 226 163 559 526 184 353 " +
        "Wgt N 1069 69 245 413 202 141 523 546 208 311 " + ["Liberal 31.5 40.8 31.0", "Conservative 32.3 23.4 15.4", "NDP 19.7 28.2 18.9", "Bloc 6.2 0.0 27.0",
        "Green 9.0 5.4 7.4", "People's 1.1 2.2 0.0", "Other 0.2 0.0 0.3"].map(line => line.replace(" ", " % ") + " 31.0 12.0 27.0 31.0 32.0 30.0 33.0").join(" ") + undecided;
    const older = parseOlderReport(`Nightly Tracking, three day rolling average ending October 12th, 2019 ${getTable(" Undecided % 11.1 1.0")} Tracking ${getTable("")} Tracking`);
    assert.deepEqual([older.end, getValues(older)], ["2019-10-12", [31.5, 32.3, 19.7, 6.2, 9, 1.1]]);
    assert.deepEqual(getRegions(older), [["ca-atlantic", 106, 40.8, 0], ["ca-qc", 262, 31, 27]]); // The other ones are made up, and add up to too much
    // The last reports from 2025 have the sample sizes in rows
    const rows = regional.replace(/Canada \(n=1,150\).*?\(n=250\)/, "Canada Atlantic Quebec Weighted n=80 n=260 Unweighted n=106 n=250");
    assert.deepEqual(getRegions(parseOlderReport(rows)), expected);
});

test("the parties from before 2004 are read", () => {
    const report = parseOlderReport("THE BALLOT (committed voters only) BQ 6% NDP 10% CA 19% PC 16% Liberal 49% Target Groups (+/- index score) LIB CA PC " +
        "THE METHODOLOGY Between April 20th and April 24th, 2002, SES conducted a total of 1,000 telephone interviews across Canada. Results are accurate ± 3.1%");
    assert.deepEqual([report.end, report.sample, report.marginOfError, report.parties], ["2002-04-24", 1000, 3.1,
        { "ca-lpc": 49, "ca-pc": 16, "ca-ca": 19, "ca-ndp": 10, "ca-bq": 6 }]);
});

test("fails if it isn't sure", () => {
    const edit = (text, from, to) => () => parseOlderReport(text.replace(from, to));
    assert.throws(edit(daily, "NDP 18 16", "Others 18 16"), /ca-ndp, but found 0/);
    assert.throws(edit(daily, "Liberal 41 38", "Liberal 41 18"), /don't add up/);
    assert.throws(edit(daily, "Dec 30 Jan 3", "Dec 30 Jan 5"), /find the date/); // The columns aren't the same anymore
    assert.throws(edit(monthly, "May 3rd , 2010", "June 3rd , 2010"), /find the date/);
    assert.throws(edit(weekly, "Bloc 5.2%", "Green 5.2%"), /ca-bq, but found 0/);
    assert.throws(() => parseOlderReport("Something else"), /find the date/);
});

test("the reports are recognized on every website that they had", async () => {
    const links = ["http://www.sesresearch.com/election/SES%20CPAC%20June%201E.pdf", "http://nanosresearch.com/library/polls/2013-04-BallotE.pdf",
        "https://web.archive.org/web/20110516003102/http://www.nanosresearch.com/election2011/20110428-BallotE.pdf",
        "http://www.nanos.co/wp-content/uploads/2018/07/a.pdf",
        "https://secureservercdn.net/198.71.233.47/823.910.myftpupload.com/wp-content/uploads/2019/10/a.pdf"];
    assert.deepEqual(links.filter(link => !nanos.isReport(link)), []);
    for (const link of ["https://example.com/?http://www.nanosresearch.com/a.pdf", "https://web.archive.org/web/2011/http://example.com/a.pdf",
        "https://nanos.co/dataportal/", "https://secureservercdn.net/1.2.3.4/example.com/wp-content/uploads/2019/10/a.pdf", "https://www.nanosresearch.com.example.com/a.pdf"]) {
        assert.equal(nanos.isReport(link), false);
    }
    const file = new Uint8Array(createPdf([daily.replace(/(.{100}\S*) /g, "$1\n")]));
    const report = await nanos.parse(file, links[0]);
    assert.equal(report.end, "2006-01-03");
    assert.deepEqual(await nanos.parseQuestions([file], report), { questions: [], problems: [] });
});

