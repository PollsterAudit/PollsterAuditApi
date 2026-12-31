import { handlers, hashResult, normalizeUrl } from "./compare.js";
import { getSchemaErrors } from "./schemas.js";
import { getAnyText, getLinkedPdfs, mentionsDay, mentionsNumber, mentionsParties, mentionsResult, mentionsTogether, readAny, readerVersion } from "./sources/pollsters/general.js";
import { download } from "./sources/pollsters/reading.js";
import { getJsonFile } from "./utils.mjs";

export const maxChecks = 20; // Links per update, for every election together
const maxTime = 3 * 60000; // Per update. Otherwise a few slow websites delay everything
const maxAttempts = 3;
const maxDays = 14; // Between the date on Wikipedia, and another one in the report
const maxOwnDays = 3; // Wikipedia is often a day or two off
const maxLinked = 2; // PDFs from the same page
const minMentions = 4;
const minCharted = 5; // Fewer numbers could be from another question
const maxScaled = 0.6; // Points, since both numbers can be rounded
const minText = 300; // Less than this is a scan, or a page that needs a browser
// Other errors can also be from a website that doesn't allow bots
const deadErrors = ["ENOTFOUND", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH"];
// Those don't let us download anything, or only have scans of newspapers
const blockedHosts = /(?:^|\.)(?:twitter\.com|x\.com|youtube\.com|youtu\.be|facebook\.com|linkedin\.com|instagram\.com|numerique\.banq\.qc\.ca)$/;

export function getCheckedPath(election) {
    return `_saved/checked/${election.id}`;
}

function loadChecked(election, apiDir) {
    try {
        const saved = getJsonFile(`${apiDir}${getCheckedPath(election)}.json`);
        return saved && getSchemaErrors("data/checked", saved).length === 0 ? saved.reports : [];
    } catch {
        return []; // Invalid json. The links just get checked again
    }
}

function getKey({ pollster, region, url, end, wikipediaHash }) {
    return JSON.stringify([pollster, region, url, end, wikipediaHash]);
}

// Reports and newspapers round their numbers in different ways
function isSameResult(onWikipedia, inReport) {
    const isRounded = Number.isInteger(onWikipedia) || Number.isInteger(inReport);
    return Math.abs(onWikipedia - inReport) <= (isRounded ? 0.5 : 0) + 1e-9;
}

/**
 * Compares what a report says with a result on Wikipedia. Reports have a lot of tables and older results in them, so this
 * only says that something is different if it's sure that it found the same poll
 *
 * @param readings what each parser found, from the one that knows the most about this report to the one that knows the least
 * @param regions how many regions Wikipedia uses this report for
 * @return same, different, or unsure. With what's different
 */
export function compareReadings(readings, text, end, result, regions = 1) {
    const known = Object.keys(result.parties).filter(id => result.parties[id] !== null);
    const getWrong = parties => Object.keys(parties).filter(id => !isSameResult(result.parties[id], parties[id]));
    // The two largest parties have to be in there, otherwise a few small numbers could match anything
    const largest = known.toSorted((a, b) => result.parties[b] - result.parties[a]).slice(0, 2);
    const getUsable = (sets, least) => sets.map(parties => Object.fromEntries(Object.entries(parties).filter(([id]) => known.includes(id))))
        .filter(parties => largest.every(id => id in parties) && Object.keys(parties).length >= Math.min(least, known.length));
    const all = readings.flatMap(({ parties, others = [] }) => [parties, ...others]);
    const isClose = parties => getWrong(parties).length > 0 && getWrong(parties).length <= 2 && largest.every(id => !getWrong(parties).includes(id));
    // Another table can't overrule those if it doesn't have the parties that are different
    const wrong = getUsable(readings.map(({ parties }) => parties), 4).filter(isClose).flatMap(getWrong);
    const isFound = getUsable(all, 3).concat(getUsable(readings.flatMap(({ groups = [] }) => groups), 4))
        .some(parties => getWrong(parties).length === 0 && wrong.every(id => id in parties));
    // Otherwise a chart without names hides two parties that are swapped on Wikipedia
    const isContradicted = getUsable(all, 4).some(isClose);
    // Some articles only mention the first two
    const isShort = getUsable(all, 2).some(parties => getWrong(parties).length === 0) && !isContradicted &&
        mentionsDay(text, end) && result.sample !== null && mentionsNumber(text, result.sample);
    // Others have the parties all over the text. A few large numbers could be from anywhere, so every party has to be in there
    const isMentioned = known.length >= minMentions && mentionsDay(text, end) && readings.some(({ mentions }) => mentions && known.every(id =>
        [...mentions[id] ?? []].some(value => isSameResult(result.parties[id], value))));
    const isCharted = known.length >= minCharted && !isContradicted && mentionsDay(text, end) &&
        mentionsTogether(text, known.map(id => result.parties[id]), isSameResult);
    // Wikipedia only has decided voters, but some reports still have the other ones in there
    const isScaled = known.length >= minMentions && mentionsDay(text, end) && getUsable(all, known.length).some(parties => {
        const getSum = results => known.reduce((sum, id) => sum + results[id], 0);
        const scale = getSum(result.parties) / getSum(parties);
        return scale > 1.03 && scale < 1.6 && known.every(id => Math.abs(result.parties[id] - parties[id] * scale) <= maxScaled);
    });
    let differences = [];
    if (!isFound && !isShort && !isMentioned && !isCharted && !isScaled) {
        const [best = {}] = getUsable(readings.map(({ parties }) => parties), 4);
        differences = getWrong(best);
        // Otherwise it's another table, another poll, or a sentence that the parser doesn't understand
        const isUnclear = differences.some(id => mentionsResult(text, id, value => isSameResult(result.parties[id], value), known));
        if (isUnclear || differences.length === 0 || differences.length > 2 || Object.keys(best).length - differences.length < 3) {
            return { status: "unsure", differences: [] };
        }
    }
    const find = key => readings.map(reading => reading[key] ?? null).find(value => value !== null) ?? null;
    // The closest date in the report can be from another poll, or when it was published
    const days = Math.abs(Date.parse(find("end")) - Date.parse(end)) / 86400000;
    if (find("end") !== null && days <= maxDays && !mentionsDay(text, end)) {
        differences.unshift("date");
    }
    // Reports only have those for everyone, except when they're about a single region. And only for the newest poll, in one
    // that lists older ones
    const isAlone = regions === 1 && !(days > maxOwnDays);
    if (isAlone && result.marginOfError !== null && find("marginOfError") !== null && !mentionsNumber(text, result.marginOfError) &&
        Math.abs(result.marginOfError - find("marginOfError")) > 0.05 + 1e-9) {
        differences.unshift("marginOfError");
    }
    if (isAlone && result.sample !== null && find("sample") !== null && !mentionsNumber(text, result.sample)) {
        differences.unshift("sample");
    }
    return { status: differences.length > 0 ? "different" : "same", differences };
}

/**
 * Downloads a report, and gets its text
 *
 * @return the text and its file, or the status if it can't be read
 */
async function getReport(url, isAbout, getFile, busyHosts) {
    const { hostname } = new URL(url);
    if (busyHosts.has(hostname)) {
        return { status: "failed", isBusy: true };
    }
    let file;
    try {
        file = await getFile(url);
    } catch (error) {
        const status = error.response?.status;
        if ([404, 410].includes(status)) {
            return { status: "missing", isDead: true };
        }
        if (status === 429) {
            busyHosts.add(hostname); // Until the next update
            return { status: "failed", isBusy: true };
        }
        if (deadErrors.includes(error.code)) {
            return { status: "failed", isDead: true }; // It can also be our own connection
        }
        // Server errors can work later
        return { status: status >= 400 && status < 500 && ![408, 425].includes(status) ? "blocked" : "failed" };
    }
    let text;
    try {
        text = await getAnyText(file);
    } catch (error) {
        console.warn(`Unable to read ${url}: ${error.message}`);
        return { status: "images" };
    }
    if (text !== null && text.length >= minText && isAbout(text)) {
        return { url, file, text };
    }
    return { status: text === null || text.length < minText ? "images" : "missing", url, file };
}

/**
 * Gets a report, or the copy of it from the Internet Archive if the link is dead
 */
async function findReport(url, { pollster, end }, isAbout, getFile, busyHosts) {
    if (blockedHosts.test(new URL(url).hostname)) {
        return { status: "blocked" };
    }
    const report = await getReport(url, isAbout, getFile, busyHosts);
    // Nanos only lets us use the links that are on Wikipedia
    if ((report.status !== "missing" && !report.isDead) || pollster === "nanos" || url.includes("//web.archive.org/")) {
        return report;
    }
    const copy = await getReport(`https://web.archive.org/web/${end.replaceAll("-", "")}id_/${url}`, isAbout, getFile, busyHosts);
    return copy.text ? copy : { ...report, status: copy.status, isBusy: copy.isBusy }; // The page can still have a link to the report
}

/**
 * Compares the polls on Wikipedia with the links that it has for them. Works for every pollster, election, and region. <br>
 * This only checks a few links per update, and the same one is only downloaded again if Wikipedia changes. Never has the
 * numbers of a report in it, since this isn't sure enough to use them. This never throws, since the update doesn't
 * depend on it.
 *
 * @param polls the polls from Wikipedia, before the regional ones are added to the national ones
 * @param isCompared checks if a link is already compared by the parser of that pollster
 * @param limit.left how many links can still be downloaded in this update
 * @param limit.until when to stop, in milliseconds
 * @param limit.busyHosts the websites that got too many requests from us in this update
 * @return the file to save, or null if nothing was checked yet
 */
export async function checkReports(election, config, polls, { apiDir }, limit, { isCompared = () => false, getFile = download } = {}) {
    const saved = new Map(loadChecked(election, apiDir).map(report => [getKey(report), report]));
    const names = new Map(config.pollsters.map(({ id, name }) => [id, name]));
    const checks = new Map();
    for (const poll of polls.filter(poll => names.has(poll.pollster))) {
        for (const result of poll.results) {
            for (const url of new Set(poll.sources.map(({ citation }) => citation?.url && normalizeUrl(citation.url)))) {
                if (!url || !/^https?:/.test(url) || isCompared(poll.pollster, result.region, url)) {
                    continue;
                }
                const report = { pollster: poll.pollster, region: result.region, url, end: poll.dates.end, wikipediaHash: hashResult(poll, result) };
                const key = getKey(report);
                const old = saved.get(key);
                // The web proxy could be able to get the ones that are blocked, except for websites that we never use
                const canRetry = old?.status === "failed" || (old?.status === "blocked" && !blockedHosts.test(new URL(url).hostname));
                const isDone = old?.readerVersion === readerVersion && (!canRetry || old.attempts >= maxAttempts);
                const isTried = old?.readerVersion === readerVersion;
                checks.set(key, { report: old ?? report, result, isDone, isTried });
            }
        }
    }
    limit.busyHosts ??= new Set();
    limit.until ??= Date.now() + maxTime;
    // The ones that failed go last, otherwise the same few links could use up every update
    const waiting = Map.groupBy([...checks.values()].filter(({ isDone }) => !isDone)
        .sort((a, b) => a.isTried - b.isTried || b.report.end.localeCompare(a.report.end)), ({ report }) => report.url);
    for (const [url, group] of waiting) {
        if (limit.left <= 0 || Date.now() > limit.until) {
            break;
        }
        const { pollster } = group[0].report;
        const parties = [...new Set(group.flatMap(({ result }) => Object.keys(result.parties)))];
        const isBlocked = blockedHosts.test(new URL(url).hostname);
        limit.left -= isBlocked ? 0 : 1;
        const found = await findReport(url, group[0].report, text => mentionsParties(text, parties), getFile, limit.busyHosts);
        const handler = handlers[pollster];
        let own = null;
        if (found.text && handler?.isReport(url)) {
            own = await Promise.resolve(handler.parse(found.file, url)).catch(() => null); // It's usually for the newer reports
        }
        const texts = found.text ? [found.text] : [];
        const regions = new Set(group.map(({ report }) => report.region)).size;
        const compare = ({ report, result }) => {
            const parties = Object.keys(result.parties).filter(id => result.parties[id] !== null);
            const readings = texts.map(text => readAny(text, { url, parties, country: config.country.id }));
            return compareReadings(own && result.region === election.region ? [own, ...readings] : readings, texts.join(" "), report.end, result, regions);
        };
        if (found.file && pollster !== "nanos" && (!found.text || group.some(check => compare(check).status === "unsure"))) {
            for (const link of getLinkedPdfs(found.file, found.url).slice(0, maxLinked)) {
                limit.left--;
                const linked = await getReport(link, text => mentionsParties(text, parties), getFile, limit.busyHosts);
                texts.push(...linked.text ? [linked.text] : []);
            }
        }
        for (const check of group) {
            const { report } = check;
            const base = { ...report, readerVersion, differences: [], attempts: (report.readerVersion === readerVersion ? report.attempts : 0) + (found.isBusy ? 0 : 1) };
            if (texts.length === 0) {
                check.report = { ...base, status: found.status };
                continue;
            }
            check.report = { ...base, ...compare(check) };
        }
    }
    const reports = [...checks.values()].map(({ report }) => report).filter(report => report.status); // The other ones are still waiting
    if (reports.length === 0) {
        return null;
    }
    reports.sort((a, b) => b.end.localeCompare(a.end) || getKey(a).localeCompare(getKey(b)));
    console.log(`Checked ${reports.length} of the ${checks.size} links for ${election.id}`);
    return [getCheckedPath(election), { election: election.id, reports }];
}
