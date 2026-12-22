import { createParser, findAfter, findMarginOfError, readEnd, readSample, readSentences } from "./reading.js";

const details = /(?:survey|research) was conducted (?:via online survey )?with /g;

export const abacusData = createParser({
    id: "abacus-data",
    name: "Abacus Data",
    parserVersion: 1,
    tables: {},
    urls: /^https:\/\/abacusdata\.ca\/[^?]/,
    article: "article",
    read: text => ({
        end: findAfter(text, details, readEnd),
        sample: findAfter(text, details, readSample),
        marginOfError: findMarginOfError(text),
        // There's a lot more about each region and group
        parties: [...text.matchAll(/If an election (?:was|were) held (?:today|now)(?!, which)/g)]
            .map(({ index }) => readSentences(text.substring(index, index + 500)))
            .find(results => Object.keys(results).length > 0) ?? {}
    })
});
