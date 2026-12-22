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
 * Reads the other questions in a report, and the results of each group. Some have those in another file that the page links
 * to. This never throws, since the main results don't depend on it
 */
async function readQuestions(handler, file, url, report, config) {
    if (!handler.parseQuestions) {
        return [];
    }
    try {
        const files = [file];
        for (const link of handler.getLinked?.(file, url, report) ?? []) {
            files.push(await handler.downloadReport(link));
        }
        const { questions, problems } = await handler.parseQuestions(files, report);
        const valid = questions.filter(question => getQuestionErrors(question, config).length === 0);
        console.log(`Found ${valid.length} questions, and left out ${problems.length + questions.length - valid.length}`);
        return valid;
    } catch (error) {
        console.warn(`Unable to read the questions of ${url}: ${error.message}`);
        return [];
    }
}

function createPoll(handler, report, url, election, questions, config) {
    const regions = getRegionResults(questions).filter(({ region }) =>
        region !== election.region && config.country.regions.some(({ id }) => id === region));
    // Wikipedia fills these in, since we don't know which number is the right one
    const isClear = id => !report.chart || report.chart[id] === report.parties[id];
    return {
        election: election.id,
        period: getPeriod(election, report.end),
        pollster: handler.id,
        dates: { start: null, end: report.end, precision: "day" },
        methods: report.methods,
        rolling: handler.rolling,
        results: [{
            region: election.region,
            sample: report.sample,
            marginOfError: report.marginOfError,
            parties: Object.fromEntries(Object.entries(report.parties).map(([id, value]) => [id, isClear(id) ? value : null])),
            others: null
        }, ...regions],
        ...(questions.length > 0 ? { questions } : {}),
        sources: [{ type: "pollster", url, retrieved: toIsoDate(Date.now()) }]
    };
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
 * Without a getReports, a handler only follows the links on Wikipedia. <br>
 * Only downloads new reports, and the ones where Wikipedia has changed. This never throws, since the update doesn't
 * depend on it.
 *
 * @return the files to save, and the polls from the reports that can be used. The numbers of the other ones aren't in the
 * files either. Problems stay in there until they're fixed, so an alert that couldn't be sent isn't
 * lost
 */
export async function compareWithReports(source, config, polls, { apiDir }, alerts) {
    const handler = handlers[source.pollster];
    const election = config.elections.find(election => election.id === source.election);
    const id = `${source.election}/${source.pollster}`;
    const saved = loadCompared(source, apiDir);
    const compared = new Map(saved.map(report => [report.url, report]));
    const candidates = polls.filter(poll => poll.pollster === source.pollster && getMainResult(poll, election));
    const isLinked = (poll, url) => poll.sources.some(({ citation }) =>
        citation?.url && normalizeUrl(citation.url) === url);
    const findPoll = (url, end) => {
        const citing = candidates.filter(poll => isLinked(poll, url));
        return citing.find(poll => poll.dates.end === end) ??
            (handler.getReports && candidates.find(poll => poll.dates.end === end)) ??
            (citing.length === 1 ? citing[0] : undefined); // Otherwise it could be for any of them
    };
    // Pollsters only let us use the reports that Wikipedia links to. This is checked on every update, since links can change
    const canUse = (url, end) => !source.compareOnly && candidates.some(poll => poll.dates.end === end && isLinked(poll, url));
    // The polls that the last updates got from the reports. Without them, the reports are downloaded again
    const savedPolls = source.compareOnly ? null : loadSavedPolls(toSource(handler), source, config, apiDir);
    const reportPolls = new Map((savedPolls?.isCurrent ? savedPolls.data.polls : [])
        .map(({ id, ...poll }) => [poll.sources[0].url, poll])
        .filter(([url, poll]) => canUse(url, poll.dates.end)));
    const hasPoll = end => [...reportPolls.values()].some(poll => poll.dates.end === end);
    const getHash = poll => poll ? hashResult(poll, getMainResult(poll, election)) : null;

    const fail = error => {
        alerts.push({ type: "source", id, text: `${id}: ${error.message}` });
    };
    try {
        const cited = candidates.flatMap(poll => poll.sources.map(({ citation }) =>
            citation?.url ? normalizeUrl(citation.url) : null))
            .filter(url => url && handler.isReport(url));
        const linked = new Set([...await handler.getReports?.(source) ?? [], ...cited]); // The posts only go back a year
        // Otherwise there would still be an alert for a link that was fixed
        [...compared.values()].filter(({ url, status }) => !linked.has(url) && (status === "unreadable" || !handler.getReports))
            .forEach(report => compared.delete(report.url));
        const urls = [...new Set([...linked, ...compared.keys()])];
        const isDone = url => {
            const report = compared.get(url);
            // Nothing on Wikipedia changes whether we can read it
            return report && report.parserVersion === handler.parserVersion &&
                (["unreadable", "images"].includes(report.status) || (report.wikipediaHash === getHash(findPoll(url, report.end)) &&
                    (!canUse(url, report.end) || hasPoll(report.end))));
        };
        for (const url of urls.filter(url => !isDone(url)).slice(0, maxDownloads)) {
            console.log(`Comparing ${url}`);
            const base = { url, parserVersion: handler.parserVersion, end: null, wikipediaHash: null,
                differences: [], unclear: [] };
            let file;
            try {
                file = await handler.downloadReport(url);
            } catch (error) {
                if ([404, 410].includes(error.response?.status)) {
                    compared.set(url, { ...base, status: "unreadable" }); // A dead link
                } else {
                    fail(error); // Not saved, so the next update tries again
                }
                continue;
            }
            try {
                const report = await handler.parse(file, url);
                if (!report) {
                    compared.set(url, { ...base, status: "images" });
                    continue;
                }
                // Also for the ones that are only compared, so that we know if they stop working
                const questions = await readQuestions(handler, file, url, report, config);
                const poll = findPoll(url, report.end);
                const result = poll ? compareReport(report, poll, getMainResult(poll, election)) : {};
                if (canUse(url, report.end)) {
                    reportPolls.set(url, createPoll(handler, report, url, election, questions, config));
                }
                const isSame = !result.differences?.length && !result.unclear?.length;
                compared.set(url, { ...base, end: report.end, wikipediaHash: getHash(poll),
                    status: !poll ? "pending" : isSame ? "same" : "different", ...result });
            } catch (error) {
                console.warn(`Unable to read ${url}: ${error.message}`);
                compared.set(url, { ...base, status: "unreadable" });
            }
        }
    } catch (error) {
        fail(error);
    }
    const reports = [...compared.values()].sort((a, b) =>
        (b.end ?? "").localeCompare(a.end ?? "") || a.url.localeCompare(b.url));
    let data = { pollster: source.pollster, election: source.election, reports };
    try {
        validateSchema("data/compared", data, getComparedPath(source));
    } catch (error) {
        fail(error);
        data = { ...data, reports: saved };
    }
    alerts.push(...getAlerts(source, handler.name, data.reports, config));
    const files = [[getComparedPath(source), data]];

    // A report can be uploaded twice, so only use the first one for each day
    const newestFirst = [...reportPolls.values()].sort((a, b) => b.dates.end.localeCompare(a.dates.end));
    const reportsByDay = assignIds(newestFirst.filter((poll, i) => poll.dates.end !== newestFirst[i - 1]?.dates.end))
        .filter(poll => {
            const errors = getPollErrors(poll, config);
            if (errors.length > 0) {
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
 * Checks if a handler finds the reports on a page from the config, instead of only following the links on Wikipedia
 */
export function needsUrl(pollster) {
    return Boolean(handlers[pollster].getReports);
}
