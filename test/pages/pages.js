import { loadConfig } from "../../src/config.js";

/**
 * Gets every Wikipedia page within the config, and the sections of it that we use
 */
export function getPages() {
    const { elections, sources } = loadConfig("ca");
    return sources.wikipedia.map(source => ({
        year: elections.find(election => election.id === source.election).v1Year,
        url: source.url,
        sectionNames: source.tables.map(table => table.section)
    }));
}
