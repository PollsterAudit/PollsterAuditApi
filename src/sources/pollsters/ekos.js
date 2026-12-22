import { createParser, findAfter, findMarginOfError, isSoonAfter, readEnd, readSample, readSentences, readTable } from "./reading.js";

export const ekos = createParser({
    id: "ekos",
    name: "EKOS",
    parserVersion: 1,
    linked: (url, { end }) => /^https:\/\/(?:www\.)?ekospolitics\.com\/.+datatables\d?\.pdf$/.test(url) && isSoonAfter(url, end),
    tables: {
        rename: name => /^(?:Yes|Y|No|1|2|3\+|3 up)$/.test(name) ? `Children: ${name}` : /^(?:0|1[-,]2|3[-,]4|5-9)$/.test(name) ?
            `Disinformation index: ${name}` : name.replace(/^SK ON$/, "SK/MB"), // Ontario has its own column
        getTitle: text => text.match(/Field [Dd]ates: .+?, 20\d\d (?:EKOS.+?PAGE ?\d+ )?(.{5,170}?)(?= (?:Q\w+ |FEDVT|EKOS|To what|To the best|Do you|Would you|Total |Decided Federal|(?<!Decided )Federal [Vv]ote|Social [Cc]lass|Region|Gender|Wor(?:k(?:ing)?)?-|Wkn?g|Disinformation))/)?.[1] ?? null
    },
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
