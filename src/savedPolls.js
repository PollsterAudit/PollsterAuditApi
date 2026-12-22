import { createHash } from "node:crypto";
import { getSchemaErrors } from "./schemas.js";
import { validatePolls } from "./polls/validate.js";
import { getJsonFile } from "./utils.mjs";

/**
 * Gets where the polls of a source are saved, without the extension
 */
export function getSavedPath(handler, source) {
    return `_saved/polls/${source.election}/${handler.getId(source)}`;
}

export function createSavedPolls(handler, source, config, polls) {
    return {
        source: handler.getId(source),
        url: source.url,
        election: source.election,
        configHash: createHash("sha256").update(JSON.stringify(handler.getUsedConfig(source, config))).digest("hex"),
        parserVersion: handler.parserVersion,
        polls
    };
}

/**
 * Loads the polls that the last update got from this source.
 *
 * @return the saved data, and if it's still what the source would return. isUsable if only the parser is different. Or null
 * if there isn't any
 */
export function loadSavedPolls(handler, source, config, apiDir) {
    const saved = getJsonFile(`${apiDir}${getSavedPath(handler, source)}.json`);
    if (saved === null) {
        return null;
    }
    const errors = getSchemaErrors("data/saved-polls", saved);
    if (errors.length > 0) {
        console.warn(`Ignoring the saved polls for ${getSavedPath(handler, source)}: ${errors[0]}`);
        return null;
    }
    try {
        saved.polls = validatePolls(saved.polls, config).valid; // The config could've changed
    } catch (error) {
        console.warn(`Ignoring the saved polls for ${getSavedPath(handler, source)}: ${error.message}`);
        return null;
    }
    const { configHash, parserVersion } = createSavedPolls(handler, source, config, []);
    return {
        data: saved,
        isCurrent: saved.configHash === configHash && saved.parserVersion === parserVersion,
        isUsable: saved.configHash === configHash
    };
}

/**
 * Uses the old date for every poll which hasn't changed. Otherwise every update would have changes in it
 */
export function keepRetrievedDates(polls, savedPolls) {
    // The position changes whenever a newer poll gets added
    const getKey = ({ retrieved, position, ...source }) => JSON.stringify(source);
    const saved = new Map(savedPolls.map(poll => [poll.id, poll]));
    return polls.map(poll => {
        const old = saved.get(poll.id);
        const withoutSources = item => JSON.stringify({ ...item, sources: [] });
        if (!old || withoutSources(old) !== withoutSources(poll)) {
            return poll;
        }
        return {
            ...poll,
            sources: poll.sources.map(source => {
                const oldSource = old.sources.find(oldSource => getKey(oldSource) === getKey(source));
                return oldSource ? { ...source, retrieved: oldSource.retrieved } : source;
            })
        };
    });
}
