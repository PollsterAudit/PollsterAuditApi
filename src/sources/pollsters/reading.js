import axios from "axios";
import * as cheerio from "cheerio";
import { extractText, getDocumentProxy } from "unpdf";
import { parseCleanFloat, parseDate, toIsoDate, userAgent } from "../../utils.mjs";

// How reports write the name of each party
const partyNames = {
    "ca-lpc": "Liberals?(?: Party)?(?: of Canada)?|LPC",
    "ca-cpc": "Conservatives?(?: Party)?(?: of Canada)?|CPC|Tories",
    "ca-ndp": "New Democratic Party(?: of Canada)?(?: ?[(\\[]NDP[)\\]])?|New Democrats?|NDP",
    "ca-bq": "Bloc(?: Qu[eé]b[eé]cois)?|BQ",
    "ca-gpc": "Greens?(?: Party)?(?: of Canada)?|GPC|GRN",
    "ca-ppc": "People['’]s(?: Party)?(?: of Canada)?(?: \\(PPC\\))?|PPC",
    "ie-ff": "Fianna F[aá]il",
    "ie-fg": "Fine Gael",
    "ie-sf": "Sinn F[eé]in",
    "ie-sd": "Social Democrats",
    "ie-lab": "Labour(?: Party)?",
    "ie-gp": "Green Party",
    "ie-pbps": "PBP ?[-–] ?Solidarity",
    "ie-aon": "Aont[uú]",
    "ie-ii": "Independent Ireland"
};
const maxTotal = 102; // They're rounded
const maxResults = 12; // In a sentence
const mainParties = { ca: ["ca-lpc", "ca-cpc"], ie: ["ie-ff", "ie-fg"] };

// Sentences about a region, a group, or an older poll
const otherResults = new RegExp("\\b(?:(?:in|among|with) (?:Quebec|Ontario|Alberta|British Columbia|BC|B\\.C|Atlantic|the " +
    "Prairies|men|women|those|the most)|previous (?:survey|poll)|in our)", "i");

const months = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|" +
    "Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?";
const weekday = "(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, )?";
const day = "\\d{1,2}(?:st|nd|rd|th)?";
const year = "20\\d\\d(?!\\d)";
const to = " ?(?:to|and|[-–—]) ?";
const dateRanges = new RegExp([
    // December 26, 2025 to January 3, 2026 | May 17-30, 2026 | Thursday, August 28th to Monday, September 1st, 2025
    `(?<month1>${months}) ${day}(?:,? ${year})?${to}${weekday}(?:(?<month2>${months}) )?(?<day1>${day}),? (?<year1>${year})`,
    `${day}(?: ${months})?${to}(?<day2>${day}) (?<month3>${months}),? (?<year2>${year})` // 20th – 26th November 2026
].join("|"));

/**
 * Gets the text of a report, with everything separated by single spaces
 *
 * @param selector the article in a webpage. Otherwise the text can be from the menu, or another article
 */
async function getText(file, selector) {
    let text;
    if (Buffer.from(file.subarray(0, 5)).toString("latin1") === "%PDF-") {
        text = (await extractText(await getDocumentProxy(file, { verbosity: 0 }))).text.join(" ");
    } else {
        const $ = cheerio.load(new TextDecoder().decode(file));
        $("script, style, noscript").remove();
        const article = $(selector).first();
        article.find("*").append(" ").prepend(" "); // Otherwise there's nothing between the cells of a table
        text = article.text().replace(/ +(?=[.,;:%)])/g, "");
    }
    return text.replace(/\s+/g, " ").trim();
}

/**
 * Creates the parser of a pollster that we only get the reports from by following the links on Wikipedia
 *
 * @param urls matches the urls that this can read
 * @param article the selector of the article, if some are webpages
 * @param read gets a report from its text. Anything that it's not sure about should be null, or left out for a party.
 * Those aren't compared, which is better than saying that Wikipedia is wrong
 */
export function createParser({ id, name, parserVersion, urls, article = "body", read }) {
    return {
        id, name, parserVersion, rolling: null,
        isReport: url => urls.test(url),
        async downloadReport(url) {
            const { data } = await axios.get(url, {
                timeout: 60000, headers: { "User-Agent": userAgent }, responseType: "arraybuffer", maxContentLength: 50_000_000
            });
            return new Uint8Array(data);
        },
        async parse(file) {
            const text = await getText(file, article);
            if (text.length < 300) {
                return null; // Only has images
            }
            const report = { end: null, methods: null, sample: null, marginOfError: null, chart: null, ...read(text) };
            const total = getTotal(report.parties);
            if (total > maxTotal) {
                throw new Error("The results don't add up");
            }
            // Some have a typo, or round it to a whole number. It can't be that small
            if (report.marginOfError !== null && report.sample && 98 / Math.sqrt(report.sample) - report.marginOfError > 0.25) {
                report.marginOfError = null;
            }
            if (total === 0 && report.sample === null) {
                throw new Error("Couldn't find the results");
            }
            return report;
        }
    };
}

/**
 * Reads something after each match of a pattern
 *
 * @return what it found, or null if it's not the same after every match
 */
export function findAfter(text, pattern, read, length = 200) {
    const found = new Set([...text.matchAll(pattern)]
        .map(match => read(text.substring(match.index + match[0].length, match.index + match[0].length + length)))
        .filter(value => value !== null));
    return found.size === 1 ? [...found][0] : null;
}

/**
 * Gets the last day of the first range of dates. Never guesses the year
 */
export function readEnd(text) {
    const groups = text.match(dateRanges)?.groups;
    if (!groups) {
        return null;
    }
    const month = groups.month3 ?? groups.month2 ?? groups.month1;
    const time = parseDate(`${month.substring(0, 3)} ${parseInt(groups.day1 ?? groups.day2)}, ${groups.year1 ?? groups.year2}`);
    return time === null ? null : toIsoDate(time);
}

/**
 * Gets the first number that can be a sample size
 */
export function readSample(text) {
    return parseCleanFloat(text.match(/(?<![\d,.])(?:\d{1,2},\d{3}|\d{3,5})(?![\d%,]*\d|%)/)?.[0]);
}

export function readMarginOfError(text) {
    const match = text.match(/(?:±|\+\/ ?[-–]|plus or minus) ?(\d(?:\.\d+)?)(?!\d)/);
    return match ? Number(match[1]) : null;
}

/**
 * Finds the margin of error of the whole sample
 */
export function findMarginOfError(text) {
    return findAfter(text, /margin of error|sample of the same size|accurate to within/gi, readMarginOfError, 130);
}

function getTotal(results) {
    return Object.values(results).reduce((a, b) => a + b, 0);
}

function getIds(country) {
    return Object.keys(partyNames).filter(id => id.startsWith(country));
}

// Splits a sentence into the parties and results that are in it
function getTokens(sentence, ids) {
    const pattern = new RegExp(ids.map((id, i) =>
        // Their supporters aren't results either - E.x. 11% of Conservatives, Liberal voters
        `(?<!(?:%|per cent) of )(?<p${i}>${partyNames[id]})(?![a-z])(?! (?:voter|supporter))`).join("|") +
        // Changes aren't results - E.x. (+1), up 2%, down from 40%
        "|(?<![\\d.+−–-]|\\b(?:up|down|from|than|(?<!followed )by) )(?<number>\\d{1,2}(?:\\.\\d+)?)(?: ?%| per ?cent| points(?<=\\.\\d points))", "g");
    return [...sentence.matchAll(pattern)].map(({ groups }) =>
        groups.number ? { value: Number(groups.number) } : { id: ids.find((id, i) => groups[`p${i}`]) });
}

/**
 * Reads the results from a sentence. Results that could be from more than one party are left out
 * E.x. 44% would vote Liberal, compared with 36% for the Conservatives | The Greens and PPC are both at 2%
 */
function readSentence(sentence, ids) {
    const isShared = /\b(?:both|each|tied|all at)\b/i.test(sentence);
    const tokens = getTokens(sentence, ids);
    if (tokens.filter(token => token.value !== undefined).length > maxResults) {
        return []; // The text of a chart
    }
    const results = [];
    let parties = [];
    let number = null;
    for (let i = 0; i < tokens.length; i++) {
        const { id, value } = tokens[i];
        if (id) {
            if (number !== null) {
                results.push([id, number]);
                number = null;
            } else if (!parties.includes(id)) {
                parties.push(id);
            }
        } else if (parties.length > 1) {
            const values = tokens.slice(i, i + parties.length).map(token => token.value);
            if (values.every(value => value !== undefined) && values.length === parties.length) {
                results.push(...parties.map((id, i) => [id, values[i]])); // Liberals lead the Conservatives, 42% to 38%
                i += values.length - 1;
            } else if (isShared) {
                results.push(...parties.map(id => [id, value]));
            }
            parties = [];
        } else if (parties.length === 1) {
            results.push([parties.pop(), value]);
        } else {
            number = value;
        }
    }
    return results;
}

/**
 * Finds the first sentence that has the results of both main parties, and reads the ones after it for as long as those
 * have other parties in them
 */
export function readSentences(text, country = "ca") {
    const ids = getIds(country);
    const sentences = text.split(/(?<=(?<!vs)[.?!;•][”"]?) (?=[^a-z])| (?=Among )/).map(sentence => ({
        found: readSentence(sentence, ids),
        isOther: otherResults.test(sentence)
    }));
    for (let start = 0; start < sentences.length; start++) {
        const results = {};
        let skipped = 0;
        for (const { found, isOther } of sentences.slice(start)) {
            if (isOther || found.some(([id, value]) => id in results && results[id] !== value)) {
                break;
            }
            // There can be a sentence in between - E.x. That's a gap of 16 points
            skipped = found.some(([id]) => !(id in results)) ? 0 : skipped + 1;
            if (skipped > 1 || Object.keys(results).length + found.length === 0) {
                break;
            }
            found.forEach(([id, value]) => results[id] ??= value);
        }
        if (mainParties[country].every(id => id in results) && getTotal(results) <= maxTotal) {
            return results;
        }
    }
    return {};
}

/**
 * Reads the results from the first row of each party in a table, or a list
 *
 * @param column which number to use, starting from 0
 */
export function readTable(text, column = 0, country = "ca") {
    const results = {};
    for (const id of getIds(country)) {
        // There can be a leader after the name
        const row = text.match(new RegExp(`(?:${partyNames[id]})(?![a-z])[^%\\d]{0,30}?((?: (?:<?\\d+(?:\\.\\d+)?%?|-)(?![\\d.]))+)`));
        const value = parseFloat(row?.[1].trim().split(" ")[column]);
        if (value <= 100) {
            results[id] = value;
        }
    }
    return mainParties[country].every(id => id in results) ? results : {};
}

/**
 * Gets the text after the last match of a pattern, or nothing if it's not there
 */
export function getAfterLast(text, pattern) {
    const match = [...text.matchAll(pattern)].at(-1);
    return match ? text.substring(match.index) : "";
}
