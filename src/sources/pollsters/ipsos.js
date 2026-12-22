import { createParser, findAfter, findMarginOfError, readEnd, readSample, readSentences } from "./reading.js";

export const ipsos = createParser({
    id: "ipsos",
    name: "Ipsos",
    parserVersion: 1,
    linked: url => /^https:\/\/www\.ipsos\.com\/.+banner.+\.pdf$/i.test(url),
    tables: {
        hasCounts: true,
        // Long words are split up
        rename: name => name.replace(/^(?:vote choice|vote) /i, "").replace(/Conservati ?v ?e/, "Conservative").replace(/Pref ?er? ?r? not/, "Prefer not"),
        getTitle: text => text.match(/statements\? ?- (.+?\.)(?= |$)/)?.[1] ?? null
    },
    urls: /^https:\/\/www\.ipsos\.com\/[^?]/,
    article: "main",
    read(text) {
        if (/All Respondents \(unwtd\)/.test(text)) {
            return { sample: findAfter(text, /All Respondents \(unwtd\) /g, readSample, 10), parties: {} }; // The rows have no names
        }
        return {
            end: findAfter(text, /conducted (?:between|from|on) /g, readEnd, 60),
            sample: findAfter(text, /a sample of /g, readSample, 30),
            marginOfError: findMarginOfError(text),
            // Their results for Quebec are in the same sentence
            parties: readSentences(text.match(/federal election were held .*/)?.[0].replace(/, [^,.]* in Quebec/g, "") ?? "")
        };
    }
});
