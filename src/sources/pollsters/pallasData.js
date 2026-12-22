import { createParser, findAfter, findMarginOfError, readEnd, readSample, readSentences } from "./reading.js";

export const pallasData = createParser({
    id: "pallas-data",
    name: "Pallas Data",
    parserVersion: 1,
    linked: url => /^https:\/\/(?:marginoftruth\.substack\.com\/api\/v1\/file|(?:www\.)?pallas-data\.ca\/wp-content)\/.+\.pdf$/.test(url),
    tables: { questionFirst: true, hasBasesBelow: true },
    urls: /^https:\/\/(?:pallas-data\.ca|marginoftruth\.substack\.com\/p)\/[^?]/,
    article: ".elementor-widget-theme-post-content, .available-content",
    read: text => ({
        end: findAfter(text, /survey conducted (?:on |from )?/g, readEnd, 60),
        sample: findAfter(text, /among a sample of /g, readSample, 20),
        marginOfError: findMarginOfError(text),
        parties: readSentences(text)
    })
});
