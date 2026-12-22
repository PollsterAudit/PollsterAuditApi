import { sendAlerts } from "./alerts.js";
import { checkReports, maxChecks } from "./checkReports.js";
import { compareWithReports, handlers, maxOlderDownloads } from "./compare.js";
import { getCountryIds, loadConfig } from "./config.js";
import { combinePolls } from "./polls/polls.js";
import { mergePolls } from "./polls/merge.js";
import { validatePolls } from "./polls/validate.js";
import { publishV1 } from "./publish/v1.js";
import { publishV2 } from "./publish/v2.js";
import { publishWebpages } from "./publish/webpages.js";
import { createSavedPolls, getSavedPath, keepRetrievedDates, loadSavedPolls } from "./savedPolls.js";
import { validateSchema } from "./schemas.js";
import { WikipediaSource } from "./sources/wikipedia.js";
import { WikipediaRegionsSource } from "./sources/wikipediaRegions.js";
import { normalizePollingFirmName, writeJsonToFile } from "./utils.mjs";

/**
 * Gets the polls from a source. Uses the ones from the last update if the source is locked, or if it stopped working
 *
 * @return the polls, in the format that they're saved in. Or null if an optional source failed without any saved polls
 */
async function getPolls(handler, source, config, { apiDir }, alerts) {
    const id = `${source.election}/${handler.getId(source)}`;
    const saved = loadSavedPolls(handler, source, config, apiDir);
    if (saved?.isCurrent && source.locked) {
        console.log(`Using the saved polls for ${id}`);
        return saved.data;
    }
    try {
        console.log(`Getting the polls for ${id}`);
        const { valid, invalid } = validatePolls(
            await handler.getPolls(source, config, saved?.isCurrent ? saved.data.polls : []), config);
        for (const { poll, errors } of invalid) {
            alerts.push({ type: "poll", id: poll.id, text: `${poll.id}: ${errors.join(", ")}` });
        }
        return createSavedPolls(handler, source, config, keepRetrievedDates(valid, saved?.data.polls ?? []));
    } catch (error) {
        if (!saved && !handler.isOptional()) {
            throw new Error(`Failed to get the polls for ${id}, and there are no saved polls: ${error.message}`);
        }
        alerts.push({ type: "source", id, text: `${id}: ${error.message}` });
        return saved?.data ?? null; // Still has the old config hash, so that locked sources try again
    }
}

function getUnknownPollsters(polls) {
    const names = new Map(polls.filter(poll => poll.pollster === null)
        .map(poll => poll.sources.find(source => source.raw).raw.pollster)
        .map(name => [normalizePollingFirmName(name), name]));
    return [...names].map(([id, name]) => ({ type: "pollster", id, text: name }));
}

/**
 * Gets every poll, and writes the api. Nothing is written if something goes wrong
 *
 * @param paths.apiDir what the last update published. Doesn't need to exist
 * @param paths.outputDir where to write the api
 */
export async function update({ baseUrl, websiteDir, apiDir, outputDir }) {
    const paths = { baseUrl, websiteDir, apiDir, outputDir };
    const pages = new Map();
    const wikipedia = new WikipediaSource(pages);
    const wikipediaRegions = new WikipediaRegionsSource(pages);
    const alerts = [];
    const countries = [];
    const saved = [];
    const compared = [];
    const checked = [];
    const limit = { left: maxChecks };
    const olderLimit = { left: maxOlderDownloads };
    for (const config of getCountryIds().map(id => loadConfig(id))) {
        const pollsByElection = new Map();
        for (const election of config.elections) {
            const getAllPolls = async (handler, sources = []) => {
                const polls = [];
                for (const source of sources.filter(source => source.election === election.id)) {
                    const data = await getPolls(handler, source, config, paths, alerts);
                    if (data) {
                        saved.push([getSavedPath(handler, source), data]);
                        polls.push(...data.polls);
                    }
                }
                return polls;
            };
            const wikipediaPolls = await getAllPolls(wikipedia, config.sources.wikipedia);
            const regionalPolls = await getAllPolls(wikipediaRegions, config.sources.wikipediaRegions);
            const reportPolls = [];
            for (const source of (config.sources.pollsters ?? []).filter(source => source.election === election.id)) {
                const { files, polls } = await compareWithReports(source, config, wikipediaPolls, paths, alerts, olderLimit);
                compared.push(...files);
                reportPolls.push(...polls);
            }
            // Another parser can still understand those
            const unreadable = new Set(compared.flatMap(([, data]) => data.reports ?? []).filter(({ status }) => status === "unreadable").map(({ url }) => url));
            const isCompared = (pollster, region, url) => region === election.region && handlers[pollster]?.isReport(url) && !unreadable.has(url) &&
                config.sources.pollsters?.some(source => source.election === election.id && source.pollster === pollster);
            const file = await checkReports(election, config, [...wikipediaPolls, ...regionalPolls], paths, limit, { isCompared });
            if (file) {
                checked.push(file);
            }
            const polls = combinePolls(wikipediaPolls, regionalPolls);
            if (polls.length > 0) {
                alerts.push(...getUnknownPollsters(polls));
                pollsByElection.set(election.id, mergePolls(polls, reportPolls).polls);
            }
        }
        countries.push({ config, pollsByElection });
    }

    for (const [path, data] of saved) {
        validateSchema("data/saved-polls", data, path);
        writeJsonToFile(outputDir, path, data);
    }
    for (const [path, data] of checked) {
        validateSchema("data/checked", data, path);
        writeJsonToFile(outputDir, path, data);
    }
    compared.forEach(([path, data]) => writeJsonToFile(outputDir, path, data));
    const canada = countries.find(({ config }) => config.country.id === "ca");
    const index = publishV1(canada.config, canada.pollsByElection, paths);
    publishV2(countries, paths);
    publishWebpages(index, paths);

    const sentAlerts = await sendAlerts(alerts, apiDir + "_saved/alerts.json");
    writeJsonToFile(outputDir, "_saved/alerts", sentAlerts);
}
