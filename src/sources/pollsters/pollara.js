import { createParser, readSample, readTable } from "./reading.js";

export const pollara = createParser({
    id: "pollara",
    name: "Pollara",
    parserVersion: 1,
    tables: { questionFirst: true },
    urls: /^https:\/\/(?:www\.)?pollara\.com\/.+\.pdf$/,
    // Only has tables, without a date
    read: text => ({
        sample: readSample(text.match(/(?:Unweighted Total|Total Interviews \(Unweighted\)) \d.{0,20}/)?.[0] ?? ""),
        parties: readTable(text.match(/(?:\(Decided Vote\)|with decided vote).*/)?.[0] ?? "")
    })
});
