import { loadJson } from "../../src/utils.mjs";

/**
 * Gets every Wikipedia page within the config, and the sections of it that we use
 */
export function getPages() {
    return loadJson("../config/sources.json").sources.wikipedia.map(source => ({
        year: source.year,
        url: source.url,
        sectionNames: (source.chunks ?? [source]).flatMap(({ sectionTables }) =>
            Array.isArray(sectionTables) ? sectionTables : Object.keys(sectionTables))
    }));
}
