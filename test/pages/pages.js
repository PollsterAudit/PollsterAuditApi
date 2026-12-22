import { getCountryIds, loadConfig } from "../../src/config.js";

/**
 * Gets every Wikipedia page within the config, and the sections of it that we use
 */
export function getPages() {
    return getCountryIds().map(id => loadConfig(id)).flatMap(({ elections, sources }) => sources.wikipedia.map(source => ({
        // The name of the saved file
        name: String(elections.find(election => election.id === source.election).v1Year ?? source.election),
        url: source.url,
        sectionNames: source.tables.map(table => table.section)
    })));
}
