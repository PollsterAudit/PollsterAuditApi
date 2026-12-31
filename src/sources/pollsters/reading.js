import axios from "axios";
import * as cheerio from "cheerio";
import { extractText, getDocumentProxy } from "unpdf";
import { parseCleanFloat, parseDate, toIsoDate, userAgent } from "../../utils.mjs";
import { checkQuestions, createQuestions, findQuestion, splitTable } from "./questions.js";
import { getPages, readHtmlTables, readTables as readPdfTables } from "./tables.js";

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
const maxLinked = 3; // Ipsos has a separate file for each set of groups
const maxDays = 45; // Between a poll, and the pdf with its tables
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

function isPdf(file) {
    return Buffer.from(file.subarray(0, 5)).toString("latin1") === "%PDF-";
}

/**
 * Gets the text of a report, with everything separated by single spaces
 *
 * @param selector the article in a webpage. Otherwise the text can be from the menu, or another article
 */
async function getText(file, selector) {
    let text;
    if (isPdf(file)) {
        // This takes the data, so the questions need their own copy
        text = (await extractText(await getDocumentProxy(file.slice(), { verbosity: 0 }))).text.join(" ");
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
 * Creates the parser of a pollster that we only get the reports from by following the links on Wikipedia. <br>
 * These can find the numbers of another question, so they're cautious. Those are never used without comparing them first
 *
 * @param urls matches the urls that this can read
 * @param article the selector of the article, if some are webpages
 * @param linked checks if a pdf that the page links to has the tables of the same poll
 * @param tables how to read the questions from the tables. Leave this out if the reports don't have any
 * @param read gets a report from its text. Anything that it's not sure about should be null, or left out for a party.
 * Those aren't compared, which is better than saying that Wikipedia is wrong
 */
export function createParser({ id, name, parserVersion, urls, article = "body", linked, tables, read }) {
    return {
        id, name, parserVersion, rolling: null, isCautious: true,
        isReport: url => urls.test(url),
        downloadReport: download,

        /**
         * Gets the urls of the pdfs with tables that a page links to. Only the ones from this poll
         */
        getLinked(file, url, report) {
            if (!linked || isPdf(file)) {
                return [];
            }
            const $ = cheerio.load(new TextDecoder().decode(file));
            const links = $("a[href]").toArray().map(link => URL.parse($(link).attr("href").trim(), url)?.href);
            return [...new Set(links)].filter(link => link?.startsWith("https://") && linked(link, report)).slice(0, maxLinked);
        },

        /**
         * Reads every question from the tables of a report, with the results of each group
         *
         * @param files the report, followed by the pdfs that it links to
         * @return the questions, and what was wrong with the ones that were left out
         */
        async parseQuestions(files, report) {
            const found = [];
            for (const file of tables ? files : []) {
                found.push(...isPdf(file) ? await readPdfQuestions(file, tables) : readHtmlQuestions(file, article, tables));
            }
            return checkQuestions(found, report.parties);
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

export async function download(url) {
    try {
        const { data } = await axios.get(url, {
            timeout: 60000, headers: { "User-Agent": userAgent }, responseType: "arraybuffer", maxContentLength: 50_000_000
        });
        return new Uint8Array(data);
    } catch (error) {
        // The older files of EKOS only redirect to themselves with www
        if (error.code === "ERR_FR_TOO_MANY_REDIRECTS" && url.includes("://www.")) {
            return download(url.replace("://www.", "://"));
        }
        throw error;
    }
}

/**
 * Gets the questions from the tables of a webpage
 */
function readHtmlQuestions(file, article, options) {
    const answers = {}; // Of each question
    let last = null;
    return readHtmlTables(new TextDecoder().decode(file), article).flatMap(({ texts, ...table }) => {
        const above = findQuestion(texts.join(" "), true);
        const text = last = above ?? last;
        return splitTable(table).flatMap(table => {
            const names = JSON.stringify(table.rows.map(({ label }) => label));
            // Otherwise the question of this table is in an image, and we only found the one of another table
            const isSame = text !== null && (answers[text] ??= names) === names;
            return createQuestions(table, { ...options, text: isSame ? text : null, isNearby: true });
        });
    });
}

/**
 * Reads a chart that has a name followed by the result, for each of its lines - E.x. Bloc | Québécois | 6%
 *
 * @param items the text of a page, in the same order as in the file
 * @return a table with the total, or null if there's a result without a name
 */
function readChart(items) {
    const texts = items.map(({ text }) => text.trim()).filter(text => text);
    const lines = texts.slice(texts.findLastIndex(text => text.endsWith("?")) + 1);
    const isAxis = text => /^\d+$/.test(text ?? "") || new RegExp(`^(?:(?:${months}|20\\d\\d) ?)+$`).test(text ?? "");
    const rows = [];
    let label = [];
    for (const [i, text] of lines.entries()) {
        if (isAxis(text)) {
            label = [];
        } else if (!/^\d{1,3}%$/.test(text)) {
            label.push(text);
        } else if (label.length > 0) {
            rows.push({ label: label.join(" "), values: [parseInt(text)] });
            label = [];
        } else if (!isAxis(lines[i - 1]) && !isAxis(lines[i + 1])) {
            return null;
        }
    }
    return rows.length > 1 ? { names: ["Total"], rows } : null;
}

/**
 * Gets the questions from the tables of a pdf
 *
 * @param questionFirst if the question is always above its table, instead of anywhere on the page
 * @param hasCharts if pages without a table can have a chart of a question
 * @param chartFirst if the page before a table has a chart with the totals. Some tables are empty
 * @param isHyphenated if words can continue on the next line
 * @param getTitle gets what a page is about from its text, if it doesn't have the whole question
 */
async function readPdfQuestions(file, { hasCounts, hasBasesBelow, questionFirst = false, chartFirst = false, hasCharts = false, isHyphenated = false, getTitle,
    ...options }) {
    const questions = [];
    let charts = [];
    let base = null;
    let last = null;
    for (const items of await getPages(file)) {
        const page = readPdfTables(items, { hasCounts, hasBasesBelow, base });
        // The next page has the names of the answers, in the same order
        const chart = items.filter(({ text }) => /^\d{1,3} ?%$/.test(text)).map(({ text }) => parseInt(text));
        base = page.base.length > 0 ? page.base : null;
        // Otherwise it could be the question of another table
        const pageQuestion = page.tables.length === 1 || findQuestion(page.text) === findQuestion(page.text, true) ? findQuestion(page.text) : null;
        for (const table of page.tables) {
            if (chartFirst && charts.length === table.rows.length && table.rows.every(({ values }) => values.every(value => value === null))) {
                table.rows.forEach(({ values }, i) => values[0] = charts[i]);
            }
            const above = findQuestion(table.texts.join(" "), true);
            // A table can continue on the next page
            const text = above ?? (questionFirst ? last : pageQuestion);
            last = text;
            const title = getTitle?.(table.texts.join(" ")) ?? (page.tables.length === 1 ? getTitle?.(page.text) : null) ?? null;
            const question = isHyphenated ? text?.replace(/(?<=\p{Ll})- (?=\p{Ll})/gu, "") : text;
            questions.push(...createQuestions(table, { ...options, text: question ?? null, title }));
        }
        if (page.tables.length === 0) {
            last = findQuestion(page.text, true) ?? last; // The table is on the next page
            charts = chart;
            const table = hasCharts ? readChart(items) : null;
            if (table) {
                questions.push(...createQuestions(table, { ...options, text: findQuestion(page.text) }));
            }
        }
    }
    return questions;
}

/**
 * Checks if a file is from right after a poll, using the date in its name. Pages can also link to the tables of older polls
 */
export function isSoonAfter(url, end) {
    const date = url.match(/(20\d\d)[.-]?(\d\d)[.-]?(\d\d)[^/]*$/)?.slice(1).join("-");
    const days = (Date.parse(date) - Date.parse(end)) / 86400000;
    return days >= 0 && days <= maxDays;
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
