import { createParser, findAfter, readSample, readSentences } from "./reading.js";

export const sparkAdvocacy = createParser({
    id: "spark-advocacy",
    name: "Spark Advocacy",
    parserVersion: 1,
    urls: /^https:\/\/(?:(?:www\.)?sparkadvocacy\.ca\/insights|bruce728\.substack\.com\/p)\/[^?]/,
    // Their dates don't have a year, or have the wrong one
    read: text => ({
        sample: findAfter(text, /\bpolling \(Sample |national survey \(/g, readSample, 20),
        parties: readSentences(text.match(/(?:Our latest |In an election ).*/)?.[0] ?? "")
    })
});
