import { createParser, findAfter, findMarginOfError, readEnd, readSample, readTable } from "./reading.js";

export const redC = createParser({
    id: "red-c",
    name: "Red C",
    parserVersion: 1,
    tables: {},
    urls: /^https:\/\/(?:www\.)?redcresearch\.(?:com|ie)\/.+\.pdf$/, // The others are articles from newspapers
    read: text => ({
        end: findAfter(text, /interviewed a random sample of /g, readEnd),
        sample: findAfter(text, /interviewed a random sample of /g, readSample, 20),
        marginOfError: findMarginOfError(text),
        parties: readTable(text.match(/With change vs\. Last Poll.*/)?.[0] ?? "", 0, "ie")
    })
});
