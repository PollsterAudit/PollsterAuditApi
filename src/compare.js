import { createHash } from "node:crypto";
import { getSchemaErrors, validateSchema } from "./schemas.js";
import { nanos } from "./sources/pollsters/nanos.js";
import { assignIds, getMainResult, getPeriod } from "./polls/polls.js";
import { getPollErrors } from "./polls/validate.js";
import { createSavedPolls, getSavedPath, loadSavedPolls } from "./savedPolls.js";
import { getJsonFile, toIsoDate } from "./utils.mjs";

const maxDownloads = 5; // Per update. The first ones catch up with the older reports

const handlers = { nanos };

// What's needed to save the polls of a handler
function toSource(handler) {
    return {
        parserVersion: handler.parserVersion,
        getId: () => handler.id,
        getUsedConfig: (source, config) =>
            ({ source, election: config.elections.find(election => election.id === source.election) })
    };
}

function createPoll(handler, report, url, election) {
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
        }],
        sources: [{ type: "pollster", url, retrieved: toIsoDate(Date.now()) }]
    };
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

function hashResult(poll, result) {
    const { sample, marginOfError, parties } = result;
    return createHash("sha256").update(JSON.stringify([poll.dates.end, sample, marginOfError, parties])).digest("hex");
}

/**
 * Compares a report with the same poll on Wikipedia. The numbers have to be exactly the same
 *
 * @return what's different, and which of those the report itself isn't clear about
 */
export function compareReport(report, poll, result) {
    const differences = [];
    const unclear = [];
    if (poll.dates.end !== report.end) {
        differences.push("date");
    }
    for (const key of ["sample", "marginOfError"]) {
        if (result[key] !== report[key]) {
            differences.push(key);
        }
    }
    for (const id in report.parties) {
        if (result.parties[id] !== report.parties[id]) {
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
    const findPoll = (url, end) => candidates.find(poll => poll.dates.end === end) ??
        candidates.find(poll => poll.sources.some(({ citation }) => citation?.url === url));
    // Pollsters only let us use the reports that Wikipedia links to. This is checked on every update, since links can change
    const canUse = (url, end) => !source.compareOnly && candidates.some(poll => poll.dates.end === end &&
        poll.sources.some(({ citation }) => citation?.url === url));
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
        const cited = candidates.flatMap(poll => poll.sources.map(({ citation }) => citation?.url))
            .filter(url => url && handler.isReport(url));
        const linked = new Set([...await handler.getReports(source), ...cited]); // The posts only go back a year
        // Otherwise there would still be an alert for a link that was fixed
        [...compared.values()].filter(report => report.status === "unreadable" && !linked.has(report.url))
            .forEach(report => compared.delete(report.url));
        const urls = [...new Set([...linked, ...compared.keys()])];
        const isDone = url => {
            const report = compared.get(url);
            // Nothing on Wikipedia changes whether we can read it
            return report && report.parserVersion === handler.parserVersion &&
                (report.status === "unreadable" || (report.wikipediaHash === getHash(findPoll(url, report.end)) &&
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
                const poll = findPoll(url, report.end);
                const result = poll ? compareReport(report, poll, getMainResult(poll, election)) : {};
                if (canUse(url, report.end)) {
                    reportPolls.set(url, createPoll(handler, report, url, election));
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
