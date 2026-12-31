import { createParser, findAfter, findMarginOfError, getAfterLast, isSoonAfter, readEnd, readSample, readSentences,
    readTable } from "./reading.js";

export const angusReid = createParser({
    id: "angus-reid",
    name: "Angus Reid",
    parserVersion: 1,
    linked: (url, { end }) => /^https:\/\/angusreid\.org\/.+tables\.pdf$/i.test(url) && isSoonAfter(url, end),
    tables: {
        getTitle: text => text.match(/Q\w+\. ?\[([^\]]{4,150})\]/)?.[1] ?? null,
        rename: name => /^(?:High|Medium|Low|Very low)$/.test(name) ? `Financial pressure: ${name}` : name
    },
    urls: /^https:\/\/angusreid\.org\/[^?]/,
    article: ".elementor-widget-theme-post-content",
    read(text) {
        if (/Unweighted sample size \d/.test(text)) {
            return { // Only tables, without a date. The last one is for decided voters
                sample: readSample(text.match(/Unweighted sample size (.{0,20})/)[1]),
                parties: readTable(getAfterLast(text, /Conservative Party of Canada(?= \d+%)/g))
            };
        }
        return {
            end: findAfter(text, /conducted an online survey from /g, readEnd, 60),
            sample: findAfter(text, /randomized sample of /g, readSample, 20),
            marginOfError: findMarginOfError(text),
            parties: readSentences(text)
        };
    }
});
