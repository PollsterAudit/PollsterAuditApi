import { createParser, findAfter, findMarginOfError, readEnd, readSample, readSentences, readTable } from "./reading.js";

export const researchCo = createParser({
    id: "research-co",
    name: "Research Co.",
    parserVersion: 1,
    urls: /^https:\/\/(?:www\.)?researchco\.ca\/[^?]/,
    article: "article",
    read(text) {
        const table = text.match(/Decided Voters (Liberal Party \d.*)/)?.[1];
        return {
            end: findAfter(text, /online (?:survey|study) conducted (?:from|on) /g, readEnd, 60),
            sample: findAfter(text, /online (?:survey|study) conducted (?:from|on) .{0,60}? among /g, readSample, 60),
            marginOfError: findMarginOfError(text),
            parties: table ? readTable(table) : readSentences(text)
        };
    }
});
