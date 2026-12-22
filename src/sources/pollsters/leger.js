import { createParser, findAfter, findMarginOfError, readEnd, readSample, readSentences, readTable } from "./reading.js";

export const leger = createParser({
    id: "leger",
    name: "Leger",
    parserVersion: 1,
    linked: url => /^https:\/\/(?:[a-z]+\.)?leger360\.com\/.+\.pdf$/i.test(url),
    tables: {},
    urls: /^https:\/\/(?:(?:www\.)?leger360\.com\/[^?]|documents\.leger360\.com\/.+\.pdf$)/,
    read(text) {
        // Total, decided voters, and then each region
        const table = text.match(/Unweighted n= [\d, ]+ … Mark Carney.*/)?.[0];
        return {
            end: findAfter(text, /Data collection from |conducted (?=from )|aged 18 or older, (?=between )/g, readEnd, 60),
            sample: findAfter(text, /Canadian sample: n ?= ?|survey was conducted .{0,60}?among /g, readSample, 20),
            marginOfError: findMarginOfError(text),
            parties: table ? readTable(table, 1) : readSentences(text.match(/Among decided voters.*|[^•]*among decided voters.*/)?.[0] ?? "")
        };
    }
});
