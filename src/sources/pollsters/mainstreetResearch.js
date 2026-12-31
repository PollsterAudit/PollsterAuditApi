import { createParser, findAfter, findMarginOfError, readEnd, readSample, readSentences, readTable } from "./reading.js";

const order = ["ca-lpc", "ca-cpc", "ca-ndp", "ca-bq", "ca-gpc", "ca-ppc"];

// There's a chart, and a table that's more precise. The table is empty in some reports
function readResults(text) {
    const table = readTable(text.match(/Liberal, \w+ [\d-].*/)?.[0] ?? "");
    const chart = text.match(/((?:\d+ % ){6,7})Response Liberal, \w+ Conservative, \w+ NDP, \w+ Bloc, \w+ Green, \w+ People/);
    if (Object.keys(table).length > 0 || !chart) {
        return table;
    }
    const values = chart[1].split(" % ").map(Number);
    return Object.fromEntries(order.map((id, i) => [id, values[i]]));
}

export const mainstreetResearch = createParser({
    id: "mainstreet-research",
    name: "Mainstreet Research",
    parserVersion: 1,
    linked: url => /_Public\.pdf$/.test(url), // The other one is for subscribers
    tables: { questionFirst: true, chartFirst: true, hasBasesBelow: true, isHyphenated: true },
    urls: /^https:\/\/(?:www\.)?mainstreetresearch\.ca\/[^?]|website-files\.com\/.+\.pdf$/,
    article: "article, .w-richtext",
    read(text) {
        const results = text.match(/\(decided and leaning voters\).*/)?.[0];
        return {
            end: findAfter(text, /(?:survey conducted|fielded over the weekend) from /g, readEnd, 100),
            sample: findAfter(text, /among a sample of |sample size of /g, readSample, 20),
            marginOfError: findMarginOfError(text),
            parties: results ? readResults(results) : readSentences(text)
        };
    }
});
