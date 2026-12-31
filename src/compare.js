import { createHash } from "node:crypto";
import { getSchemaErrors, validateSchema } from "./schemas.js";
import { abacusData } from "./sources/pollsters/abacusData.js";
import { angusReid } from "./sources/pollsters/angusReid.js";
import { ekos } from "./sources/pollsters/ekos.js";
import { innovativeResearch } from "./sources/pollsters/innovativeResearch.js";
import { ipsos } from "./sources/pollsters/ipsos.js";
import { leger } from "./sources/pollsters/leger.js";
import { liaisonStrategies } from "./sources/pollsters/liaisonStrategies.js";
import { mainstreetResearch } from "./sources/pollsters/mainstreetResearch.js";
import { nanos } from "./sources/pollsters/nanos.js";
import { pallasData } from "./sources/pollsters/pallasData.js";
import { pollara } from "./sources/pollsters/pollara.js";
import { redC } from "./sources/pollsters/redC.js";
import { researchCo } from "./sources/pollsters/researchCo.js";
import { sparkAdvocacy } from "./sources/pollsters/sparkAdvocacy.js";
import { assignIds, getMainResult, getPeriod } from "./polls/polls.js";
import { getPollErrors, getQuestionErrors } from "./polls/validate.js";
import { getRegionResults } from "./sources/pollsters/questions.js";
import { createSavedPolls, getSavedPath, loadSavedPolls } from "./savedPolls.js";
import { getJsonFile, toIsoDate } from "./utils.mjs";

const maxDownloads = 5; // Per update. The first ones catch up with the older reports
const maxOlderDownloads = 10; // Per update, for every past election together
const maxTypo = 2; // Any other difference is probably our mistake, instead of one on Wikipedia
const maxOlderTime = 2 * 60000; // Most of those are on the Internet Archive, which can be slow

export const handlers = Object.fromEntries([nanos, abacusData, angusReid, ekos, innovativeResearch, ipsos, leger, liaisonStrategies,
    mainstreetResearch, pallasData, pollara, redC, researchCo, sparkAdvocacy].map(handler => [handler.id, handler]));

// What's needed to save the polls of a handler
function toSource(handler) {
    return {
        parserVersion: handler.parserVersion,
        getId: () => handler.id,
        getUsedConfig: (source, config) =>
            ({ source, election: config.elections.find(election => election.id === source.election) })
    };
}

/**
 * Downloads the files with tables that a report links to. The ones that don't exist or aren't public are left out
 */
async function downloadLinked(handler, file, url, report) {
    const files = [];
    for (const link of handler.getLinked?.(file, url, report) ?? []) {
        try {
            files.push(await handler.downloadReport(link));
        } catch (error) {
            const status = error.response?.status;
            if (!(status >= 400 && status < 500) || [408, 429].includes(status)) {
                throw error; // Could work later
            }
            console.warn(`Unable to download ${link}: ${error.message}`);
        }
    }
    return files;
}

/**
 * Reads the other questions in a report, and the results of each group. This never throws, since the main results don't
 * depend on it
 *
 * @param files the report, followed by the files that it links to
 */
async function readQuestions(handler, files, url, report, config) {
    if (!handler.parseQuestions) {
        return [];
    }
    try {
        const { questions, problems } = await handler.parseQuestions(files, report);
        const valid = questions.filter(question => getQuestionErrors(question, config).length === 0);
        console.log(`Found ${valid.length} questions, and left out ${problems.length + questions.length - valid.length}`);
        return valid;
    } catch (error) {
        console.warn(`Unable to read the questions of ${url}: ${error.message}`);
        return [];
    }
}

const hasResults = report => Object.keys(report.parties).length > 0;

/**
 * @param onWikipedia the main result of the same poll
 */
function createPoll(handler, report, url, election, questions, config, onWikipedia) {
    const { parties, marginOfError } = onWikipedia;
    const regions = [...report.regions ?? [], ...getRegionResults(questions)].filter(({ region }) =>
        region !== election.region && config.country.regions.some(({ id }) => id === region));
    // Wikipedia fills these in, since we don't know which number is the right one
    const isClear = id => !report.chart || report.chart[id] === report.parties[id];
    // Some only have whole numbers, while Wikipedia got the exact ones from somewhere else
    const isRounded = Object.values(report.parties).every(Number.isInteger);
    const isLessPrecise = id => isRounded && !Number.isInteger(parties[id] ?? 0) && isSame(id, parties[id], report.parties[id], true);
    // E.x. 2.3 and 2.28
    const getDecimals = value => String(value ?? "").split(".")[1]?.length ?? 0;
    const isLessPreciseMargin = getDecimals(report.marginOfError) < getDecimals(marginOfError) &&
        isSame("marginOfError", marginOfError, report.marginOfError);
    // The results can be in an image. Wikipedia fills those in too, and the report still has the sample size or other questions
    const ids = Object.keys(hasResults(report) ? report.parties : parties);
    return {
        election: election.id,
        period: getPeriod(election, report.end),
        pollster: handler.id,
        dates: { start: null, end: report.end, precision: "day" },
        methods: report.methods,
        rolling: report.rolling === undefined ? handler.rolling : report.rolling,
        results: [{
            region: election.region,
            sample: report.sample,
            marginOfError: isLessPreciseMargin ? null : report.marginOfError,
            parties: Object.fromEntries(ids.map(id => [id, isClear(id) && !isLessPrecise(id) ? report.parties[id] ?? null : null])),
            others: null
        }, ...regions],
        ...(questions.length > 0 ? { questions } : {}),
        sources: [{ type: "pollster", url, retrieved: toIsoDate(Date.now()) }]
    };
}

/**
 * Creates the limit for past elections. Every one of them needs to use the same limit
 */
export function createOlderLimit() {
    return { left: maxOlderDownloads, time: maxOlderTime };
}

// The Internet Archive refuses every connection for a while after too many downloads
function isRefused(url, error) {
    return url.startsWith("https://web.archive.org/") && (!error.response || [429, 503].includes(error.response.status));
}

// Links can have characters in them that aren't allowed - E.x. É
export function normalizeUrl(url) {
    return URL.parse(url)?.href ?? null;
}

export function getComparedPath(source) {
    return `_saved/compared/${source.election}/${source.pollster}`;
}

function loadCompared(source, apiDir) {
    try {
        const saved = getJsonFile(`${apiDir}${getComparedPath(source)}.json`);
        return saved && getSchemaErrors("data/compared", saved).length === 0 ? saved.reports : [];
    } catch {
        return []; // Invalid json. The reports just get compared again
    }
}

export function hashResult(poll, result) {
    const { sample, marginOfError, parties } = result;
    return createHash("sha256").update(JSON.stringify([poll.dates.end, sample, marginOfError, parties])).digest("hex");
}

// Whether a number is the same. Some only round it differently - E.x. ±3.09 and ±3.1, or 35.5% and 36%
function isSame(key, onWikipedia, inReport, isRounded) {
    if (onWikipedia === null || onWikipedia === inReport) {
        return onWikipedia === inReport;
    }
    const difference = Math.abs(onWikipedia - inReport) - 1e-9;
    return key === "marginOfError" ? difference < 0.05 : key !== "sample" && isRounded && difference <= 0.5;
}

/**
 * Compares a report with the same poll on Wikipedia. Anything that the report doesn't mention isn't compared
 *
 * @return what's different, and which of those the report itself isn't clear about
 */
export function compareReport(report, poll, result) {
    const differences = [];
    const unclear = [];
    if (report.end !== null && poll.dates.end !== report.end) {
        differences.push("date");
    }
    for (const key of ["sample", "marginOfError"]) {
        if (report[key] !== null && !isSame(key, result[key], report[key])) {
            differences.push(key);
        }
    }
    const isRounded = Object.values(report.parties).every(Number.isInteger); // The tables can be more precise
    for (const id in report.parties) {
        if (!isSame(id, result.parties[id], report.parties[id], isRounded)) {
            const isClear = !report.chart || report.chart[id] === report.parties[id];
            (isClear ? differences : unclear).push(id);
        }
    }
    return { differences, unclear };
}

/**
 * Gets what we can use from a report, if its parser is cautious
 *
 * @param result the main result of the same poll on Wikipedia
 * @param isPast if it's for a past election. There are no alerts for those, so it can only add what Wikipedia doesn't have
 * @return the report, or null if its percentages are too different
 */
function getReliable(report, result, isPast) {
    const isRounded = Object.values(report.parties).every(Number.isInteger);
    const isKnown = id => (result.parties[id] ?? null) !== null;
    const isReliable = Object.keys(report.parties).filter(isKnown).every(id => isPast ?
        isSame(id, result.parties[id], report.parties[id], isRounded) :
        Math.abs(result.parties[id] - report.parties[id]) <= maxTypo + 1e-9);
    if (!isReliable || !isPast) {
        return isReliable ? report : null;
    }
    const getValue = key => result[key] === null || isSame(key, result[key], report[key]) ? report[key] : null;
    return {
        ...report, sample: getValue("sample"), marginOfError: getValue("marginOfError"),
        parties: Object.fromEntries(Object.entries(report.parties).filter(([id]) => isKnown(id)))
    };
}

// These are public, so they never have the numbers of the pollster in them
function getAlerts(source, name, reports, config) {
    const getName = key => ({ sample: "sample size", marginOfError: "margin of error" })[key] ??
        config.parties.find(party => party.id === key)?.abbreviations[0] ?? key;
    const alerts = [];
    for (const { url, end, status, differences, unclear } of reports) {
        const id = `${source.election}/${source.pollster}/${end ?? url}`;
        if (status === "unreadable") {
            alerts.push({ type: "source", id, text: `Unable to read a report from ${name}: ${url}` });
        } else if (status === "different") {
            const parts = [];
            if (differences.length > 0) {
                parts.push(`Wikipedia has another ${differences.map(getName).join(", ")}`);
            }
            if (unclear.length > 0) {
                parts.push(`the report has two different numbers for ${unclear.map(getName).join(", ")}`);
            }
            alerts.push({ type: "conflict", id, text: `${name}, ${end}: ${parts.join(", and ")}. ${url}` });
        }
    }
    return alerts;
}

/**
 * Compares the reports of a pollster with the polls that we got from Wikipedia. Unless the source is only compared, the
 * numbers of a report are used for as long as Wikipedia links to that same file for a poll on the same day. <br>
 * Without a url, it only follows the links on Wikipedia. <br>
 * There are no alerts for past elections, since those have a lot of dead links and nobody is waiting for them. <br>
 * Only downloads new reports, and the ones where Wikipedia has changed. This never throws, since the update doesn't
 * depend on it.
 *
 * @param limit how many reports can still be downloaded for past elections, and how much time is left for it
 * @return the files to save, and the polls from the reports that can be used. The numbers of the other ones aren't in the
 * files either. Problems stay in there until they're fixed, so an alert that couldn't be sent isn't
 * lost
 */
export async function compareWithReports(source, config, polls, { apiDir }, alerts, limit = createOlderLimit()) {
    const handler = handlers[source.pollster];
    const election = config.elections.find(election => election.id === source.election);
    const id = `${source.election}/${source.pollster}`;
    const today = toIsoDate(Date.now());
    const isPast = Boolean(election.date) && election.date < today;
    const saved = loadCompared(source, apiDir);
    const compared = Map.groupBy(saved, report => report.url); // Usually only one for each url
    const candidates = polls.filter(poll => poll.pollster === source.pollster && getMainResult(poll, election));
    const isLinked = (poll, url) => poll.sources.some(({ citation }) =>
        citation?.url && normalizeUrl(citation.url) === url);
    const findPoll = (url, end) => {
        const citing = candidates.filter(poll => isLinked(poll, url));
        return citing.find(poll => poll.dates.end === end) ??
            (source.url && candidates.find(poll => poll.dates.end === end)) ??
            (citing.length === 1 ? citing[0] : undefined); // Otherwise it could be for any of them
    };
    // Pollsters only let us use the reports that Wikipedia links to. This is checked on every update, since links can change
    const canUse = (url, end) => !source.compareOnly && candidates.some(poll => poll.dates.end === end && isLinked(poll, url));
    // The polls that the last updates got from the reports. Without them, the reports are downloaded again
    const savedPolls = source.compareOnly ? null : loadSavedPolls(toSource(handler), source, config, apiDir);
    const getKey = (url, end) => `${end} ${url}`;
    const reportPolls = new Map((savedPolls?.isUsable ? savedPolls.data.polls : [])
        .map(({ id, ...poll }) => [getKey(poll.sources[0].url, poll.dates.end), poll])
        .filter(([, poll]) => canUse(poll.sources[0].url, poll.dates.end)));
    const hasPoll = end => [...reportPolls.values()].some(poll => poll.dates.end === end);
    const getHash = poll => poll ? hashResult(poll, getMainResult(poll, election)) : null;
    // Some reports don't have a date. It's only clear which poll they're for if a single one links to it, with the same results
    const findEnd = (url, report) => {
        const [poll, ...others] = candidates.filter(poll => isLinked(poll, url));
        if (!poll || others.length > 0) {
            return null;
        }
        const { parties } = getMainResult(poll, election);
        const known = Object.keys(report.parties).filter(id => (parties[id] ?? null) !== null);
        const { differences, unclear } = compareReport(report, poll, getMainResult(poll, election));
        return known.length > 1 && !known.some(id => differences.includes(id) || unclear.includes(id)) ? poll.dates.end : null;
    };

    const fail = error => {
        if (isPast) {
            console.warn(`${id}: ${error.message}`);
        } else {
            alerts.push({ type: "source", id, text: `${id}: ${error.message}` });
        }
    };
    const getErrors = poll => getPollErrors(assignIds([poll])[0], config);
    try {
        const cited = candidates.flatMap(poll => poll.sources.map(({ citation }) =>
            citation?.url ? normalizeUrl(citation.url) : null))
            .filter(url => url && handler.isReport(url));
        const linked = new Set([...(source.url && await handler.getReports(source)) || [], ...cited]); // The posts only go back a year
        // Otherwise there would still be an alert for a link that was fixed
        [...compared.values()].flat().filter(({ url, status }) => !linked.has(url) && (status === "unreadable" || !source.url))
            .forEach(report => compared.delete(report.url));
        const urls = [...new Set([...linked, ...compared.keys()])];
        const isDone = url => compared.get(url)?.every(report => {
            if (report.status === "failed") {
                return report.tried === today;
            }
            // Nothing on Wikipedia changes whether we can read it
            return report.parserVersion === handler.parserVersion &&
                (["unreadable", "images"].includes(report.status) || (report.wikipediaHash === getHash(findPoll(url, report.end)) &&
                    (!canUse(url, report.end) || report.rejected || hasPoll(report.end))));
        });
        const hasFailed = url => compared.get(url)?.[0].status === "failed";
        const budget = isPast ? limit : { left: maxDownloads, time: Infinity };
        const started = Date.now();
        // The ones that failed go last, otherwise they could use up every update
        for (const url of urls.filter(url => !isDone(url)).sort((a, b) => hasFailed(a) - hasFailed(b))) {
            if (budget.left <= 0 || Date.now() - started >= budget.time) {
                break;
            }
            budget.left--;
            console.log(`Comparing ${url}`);
            const base = { url, parserVersion: handler.parserVersion, end: null, wikipediaHash: null,
                differences: [], unclear: [] };
            const removePolls = () => [...reportPolls].filter(([, poll]) => poll.sources[0].url === url)
                .forEach(([key]) => reportPolls.delete(key));
            const failDownload = error => {
                if ([404, 410].includes(error.response?.status)) {
                    compared.set(url, [{ ...base, status: "unreadable" }]); // A dead link
                } else if (isPast) {
                    console.warn(`Unable to download ${url}: ${error.message}`);
                    const old = compared.get(url) ?? [];
                    // Keep what we know about it, and the poll that we got from it
                    compared.set(url, [{ ...old[0] ?? base, status: "failed", tried: today }, ...old.slice(1)]);
                    if (isRefused(url, error)) {
                        limit.left = 0; // The other ones would also fail, and then wait for another day
                    }
                } else {
                    fail(error); // Not saved, so the next update tries again
                }
            };
            let file;
            try {
                file = await handler.downloadReport(url);
            } catch (error) {
                failDownload(error);
                continue;
            }
            try {
                const report = await handler.parse(file, url);
                if (!report) {
                    removePolls();
                    compared.set(url, [{ ...base, status: "images" }]);
                    continue;
                }
                report.end ??= findEnd(url, report);
                if (!hasResults(report) && candidates.filter(poll => poll.dates.end === report.end).length > 1) {
                    report.end = null; // Nothing says which one of those it's for
                }
                // They also let us use the files that those link to
                let linkedFiles = [];
                try {
                    linkedFiles = canUse(url, report.end) ? await downloadLinked(handler, file, url, report) : [];
                } catch (error) {
                    failDownload(error);
                    continue;
                }
                removePolls(); // They could be different now
                // The table with the vote has to match the results. If those are in an image, use the ones from Wikipedia
                const onWikipedia = hasResults(report) ? null : findPoll(url, report.end);
                const known = onWikipedia ? { ...report, parties: getMainResult(onWikipedia, election).parties } : report;
                // Also for the ones that are only compared, so that we know if they stop working
                const questions = await readQuestions(handler, [file, ...linkedFiles], url, known, config);
                const earlier = (report.earlier ?? []).filter(({ end }) => candidates.some(poll => poll.dates.end === end && isLinked(poll, url)));
                // Wikipedia can also only use the report for the earlier one
                const isUsed = earlier.length === 0 || candidates.some(poll => poll.dates.end === report.end && isLinked(poll, url));
                compared.set(url, [...isUsed ? [report] : [], ...earlier].map(reading => {
                    const { end } = reading;
                    const poll = findPoll(url, end);
                    const result = poll ? compareReport(reading, poll, getMainResult(poll, election)) : {};
                    const usable = canUse(url, end) && (handler.isCautious ? getReliable(reading, getMainResult(poll, election), isPast) : reading);
                    if (usable) {
                        const created = createPoll(handler, { ...usable, methods: report.methods }, url, election,
                            reading === report ? questions : [], config, getMainResult(poll, election));
                        const errors = isPast ? getErrors(created) : []; // The newer ones have an alert for those
                        if (errors.length > 0) {
                            throw new Error(errors.join(", "));
                        }
                        reportPolls.set(getKey(url, end), created);
                    }
                    const isSame = !result.differences?.length && !result.unclear?.length;
                    return { ...base, end, wikipediaHash: getHash(poll), status: !poll ? "pending" : isSame ? "same" : "different", ...result,
                        ...(usable === null ? { rejected: true } : {}) };
                }));
            } catch (error) {
                console.warn(`Unable to read ${url}: ${error.message}`);
                removePolls();
                compared.set(url, [{ ...base, status: "unreadable" }]);
            }
        }
        budget.time -= Date.now() - started; // Without what the update does between two elections
    } catch (error) {
        fail(error);
    }
    const reports = [...compared.values()].flat().sort((a, b) =>
        (b.end ?? "").localeCompare(a.end ?? "") || a.url.localeCompare(b.url));
    let data = { pollster: source.pollster, election: source.election, reports };
    try {
        validateSchema("data/compared", data, getComparedPath(source));
    } catch (error) {
        fail(error);
        data = { ...data, reports: saved };
    }
    if (!isPast) {
        alerts.push(...getAlerts(source, handler.name, data.reports, config));
    }
    const files = [[getComparedPath(source), data]];

    // A report can be uploaded twice, so only use the first one for each day
    const newestFirst = [...reportPolls.values()].sort((a, b) => b.dates.end.localeCompare(a.dates.end));
    const reportsByDay = assignIds(newestFirst.filter((poll, i) => poll.dates.end !== newestFirst[i - 1]?.dates.end))
        .filter(poll => {
            const errors = getPollErrors(poll, config);
            if (errors.length > 0 && !isPast) {
                alerts.push({ type: "poll", id: poll.id, text: `${poll.id}: ${errors.join(", ")}` });
            }
            return errors.length === 0;
        });
    if (reportsByDay.length > 0) {
        files.push([getSavedPath(toSource(handler), source), createSavedPolls(toSource(handler), source, config, reportsByDay)]);
    }
    return { files, polls: reportsByDay };
}

export function hasHandler(pollster) {
    return Object.hasOwn(handlers, pollster);
}

/**
 * Checks if a handler can find the reports on a page from the config, instead of only following the links on Wikipedia
 */
export function canUseUrl(pollster) {
    return Boolean(handlers[pollster].getReports);
}
