import { createHash } from "node:crypto";
import { getSchemaErrors, validateSchema } from "./schemas.js";
import { nanos } from "./sources/pollsters/nanos.js";
import { getMainResult } from "./polls/polls.js";
import { getJsonFile } from "./utils.mjs";

const maxDownloads = 5; // Per update. The first ones catch up with the older reports

const handlers = { nanos };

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
 * Compares the reports of a pollster with the polls that we got from Wikipedia, without publishing their numbers. <br>
 * Only downloads new reports, and the ones where Wikipedia has changed. This never throws, since the update doesn't
 * depend on it.
 *
 * @return what to save. Problems stay in there until they're fixed, so an alert that couldn't be sent isn't lost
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
    const getHash = poll => poll ? hashResult(poll, getMainResult(poll, election)) : null;

    const fail = error => {
        alerts.push({ type: "source", id, text: `${id}: ${error.message}` });
    };
    try {
        const urls = [...new Set([...await handler.getReports(source), ...compared.keys()])];
        const isDone = url => {
            const report = compared.get(url);
            // Nothing on Wikipedia changes whether we can read it
            return report && report.parserVersion === handler.parserVersion &&
                (report.status === "unreadable" || report.wikipediaHash === getHash(findPoll(url, report.end)));
        };
        for (const url of urls.filter(url => !isDone(url)).slice(0, maxDownloads)) {
            console.log(`Comparing ${url}`);
            let file;
            try {
                file = await handler.downloadReport(url);
            } catch (error) {
                fail(error);
                continue; // Not saved, so the next update tries again
            }
            const base = { url, parserVersion: handler.parserVersion, end: null, wikipediaHash: null,
                differences: [], unclear: [] };
            try {
                const report = await handler.parse(file, url);
                const poll = findPoll(url, report.end);
                const result = poll ? compareReport(report, poll, getMainResult(poll, election)) : {};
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
    const data = { pollster: source.pollster, election: source.election, reports };
    try {
        validateSchema("data/compared", data, getComparedPath(source));
    } catch (error) {
        fail(error);
        return { pollster: source.pollster, election: source.election, reports: saved };
    }
    alerts.push(...getAlerts(source, handler.name, reports, config));
    return data;
}

export function hasHandler(pollster) {
    return Object.hasOwn(handlers, pollster);
}
