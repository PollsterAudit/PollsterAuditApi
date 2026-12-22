import { getCountryIds, loadConfig } from "../../src/config.js";

/**
 * Gets every Wikipedia page within the config, and the tables of it that we use
 */
export function getPages() {
    return getCountryIds().map(id => loadConfig(id)).flatMap(({ elections, sources }) => sources.wikipedia.map(source => ({
        // The name of the saved file
        name: String(elections.find(election => election.id === source.election).v1Year ?? source.election),
        url: source.url,
        // The national ones have to be first, since they use the first section with that name
        tables: [source, ...(sources.wikipediaRegions ?? []).filter(({ url }) => url === source.url)].flatMap(({ tables }) => tables)
    })));
}
