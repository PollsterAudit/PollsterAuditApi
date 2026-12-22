import axios from "axios";
import { extractText, getDocumentProxy } from "unpdf";
import { parseCleanFloat, parseDate, parseMethods, toIsoDate, userAgent } from "../../utils.mjs";

const reportUrl = /^https:\/\/nanos\.co\/wp-content\/uploads\/(\d{4})\/(\d{2})\/[^/]+\.pdf$/;

// How the summary writes each party
const parties = {
    "ca-lpc": /Liberals at (\d+\.\d)/g,
    "ca-cpc": /Conservatives at (\d+\.\d)/g,
    "ca-ndp": /NDP at (\d+\.\d)/g,
    "ca-bq": /(?:Bloc|BQ) at (\d+\.\d)/g,
    "ca-gpc": /Greens?(?: Party)? at (\d+\.\d)/g,
    "ca-ppc": /People.?s Party(?: of Canada \(PPC\))? at (\d+\.\d)/g
};
// The order that the chart has them in
const chartOrder = Object.keys(parties);

/**
 * Finds the date that a report ended on. Some reports don't mention the year, so it's based on when it was uploaded
 */
function getEndDate(date, year, url) {
    if (year) {
        return parseDate(`${date}, ${year}`);
    }
    const [, uploadYear, uploadMonth] = url.match(reportUrl);
    const time = parseDate(`${date}, ${uploadYear}`);
    // Reports from the end of December are uploaded in January
    return time >= Date.UTC(uploadYear, uploadMonth) ? parseDate(`${date}, ${uploadYear - 1}`) : time;
}

/**
 * Gets the numbers next to the lines of the ballot chart.
 *
 * @return the numbers by party, or null if there isn't one for each party. It leaves some out when two are the same
 */
function getChart(pages) {
    const page = pages.find(page => /Ballot – LONG TERM(?! - )/i.test(page));
    const labels = page?.match(/RANK\](.*?)0\.0 10\.0/)?.[1].match(/\d+\.\d/g) ?? [];
    const values = labels.filter((label, i) => label !== labels[i - 1]).map(Number); // Some are there multiple times
    return values.length === chartOrder.length ? Object.fromEntries(chartOrder.map((id, i) => [id, values[i]])) : null;
}

/**
 * Reads the national results from the text of a weekly report
 *
 * @param pages the text of each page
 */
export function parseReport(pages, url) {
    pages = pages.map(page => page.replace(/\s+/g, " "));
    const text = pages.join(" ");
    const details = text.match(/ending (\w+ \d+)(?:, (\d{4}))? ?, n ?= ?(\d[\d,]*), accurate (\d+\.\d) percentage points/i);
    const summary = text.match(/federal ballot tracking has .*?\.(?= [A-Z])/)?.[0];
    if (!details || !summary) {
        throw new Error("Couldn't find the " + (details ? "results" : "date and sample size"));
    }
    const end = getEndDate(details[1], details[2], url);
    if (end === null) {
        throw new Error("Invalid date: " + details[1]);
    }
    const results = {};
    for (const id in parties) {
        const matches = [...summary.matchAll(parties[id])];
        if (matches.length !== 1) {
            throw new Error(`Expected a single result for ${id}, but found ${matches.length}`);
        }
        results[id] = Number(matches[0][1]);
    }
    const total = Object.values(results).reduce((a, b) => a + b);
    if (total < 90 || total > 100.5) {
        throw new Error("The results don't add up");
    }
    return {
        end: toIsoDate(end),
        // The first reports after the 2025 election were a "hybrid telephone and online random survey"
        methods: parseMethods(text.match(/RDD dual frame (.{0,60}?) survey/)?.[1]),
        sample: parseCleanFloat(details[3]),
        marginOfError: Number(details[4]),
        parties: results,
        chart: getChart(pages)
    };
}

/**
 * Nanos Research publishes a report every week, with 4 weeks of interviews. <br>
 * They're copyrighted, but Nanos said on 2026-12-22 that we can use their data as long as it's from the same link as on
 * Wikipedia. compare.js checks that. The numbers from any other report can only be compared, so never save those. <br>
 * There are also reports for subscribers, so never look for files that aren't linked.
 */
export const nanos = {
    id: "nanos",
    name: "Nanos",
    rolling: { new: 1, of: 4 },
    parserVersion: 2, // Increase this whenever parseReport changes, so that every report gets compared again

    /**
     * Checks if this is the url of a national report. Wikipedia also links to other things, such as SharePoint
     */
    isReport(url) {
        return reportUrl.test(url) && !/special|convention/i.test(url);
    },

    /**
     * Gets the urls of the national reports in their posts, from newest to oldest
     */
    async getReports(source) {
        const { data } = await axios.get(source.url, { timeout: 30000, headers: { "User-Agent": userAgent } });
        const links = data.flatMap(post => [...post.content.rendered.matchAll(/href="([^"]+)"/g)].map(match => match[1]));
        const urls = [...new Set(links)].filter(url => this.isReport(url));
        if (urls.length === 0) {
            throw new Error("No reports found"); // They probably moved
        }
        return urls;
    },

    async downloadReport(url) {
        const { data } = await axios.get(url, {
            timeout: 60000, headers: { "User-Agent": userAgent }, responseType: "arraybuffer", maxContentLength: 50_000_000
        });
        return new Uint8Array(data);
    },

    async parse(file, url) {
        const { text } = await extractText(await getDocumentProxy(file, { verbosity: 0 }));
        return parseReport(text, url);
    }
};
