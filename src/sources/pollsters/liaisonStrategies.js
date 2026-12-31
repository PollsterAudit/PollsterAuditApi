import { createParser, findAfter, findMarginOfError, readEnd, readSample, readSentences, readTable } from "./reading.js";

export const liaisonStrategies = createParser({
    id: "liaison-strategies",
    name: "Liaison Strategies",
    parserVersion: 1,
    tables: { hasCharts: true },
    // The other websites are where they upload their files
    urls: /^https:\/\/(?:(?:(?:press\.)?liaisonstrategies|www\.liaison)\.ca\/[^?]|(?:storage\.ghost\.io|(?:cdn\.prod|uploads-ssl)\.website-files\.com)\/.+\.pdf(?:\?|$))/,
    article: "article, .w-richtext",
    read(text) {
        // The one with undecided voters is first
        const tables = text.split(/which party would you vote for\?/).slice(1).map(table => table.split("National Survey")[0])
            .filter(table => !table.includes("Undecided")).map(table => readTable(table));
        return {
            end: findAfter(text, /surveyed a random sample of |[Cc]onducted (?=from )/g, readEnd),
            sample: findAfter(text, /surveyed a random sample of |polled (?=[\d,]+ Canadians)|surveyed (?=[\d,]+ Canadians)/g, readSample, 20),
            marginOfError: findMarginOfError(text),
            parties: tables.find(table => Object.keys(table).length > 0) ?? readSentences(text)
        };
    }
});
