import { createParser, findAfter, findMarginOfError, readEnd, readSample, readSentences, readTable } from "./reading.js";

export const ekos = createParser({
    id: "ekos",
    name: "EKOS",
    parserVersion: 1,
    urls: /^https?:\/\/(?:www\.)?ekospolitics\.com\/(?:index\.php\/\d{4}\/\d{2}\/[^?]|wp-content\/uploads\/.+\.pdf$)/,
    // Some only mention a few of the results, and have the rest in an image
    read(text) {
        const table = text.match(/LPC \d+\.\d%.*/)?.[0];
        return {
            end: findAfter(text, /field dates/gi, readEnd, 90),
            sample: table ? readSample(text.match(/ Total: \d.{0,20}/)?.[0] ?? "") : findAfter(text, /random sample of /g, readSample, 20),
            marginOfError: findMarginOfError(text),
            parties: table ? readTable(table) : readSentences(text.match(/\[Ottawa .*/)?.[0] ?? "")
        };
    }
});
