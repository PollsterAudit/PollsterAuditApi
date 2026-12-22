import { createParser, findAfter, readEnd, readSample, readSentences } from "./reading.js";

export const innovativeResearch = createParser({
    id: "innovative-research",
    name: "Innovative Research",
    parserVersion: 1,
    tables: {},
    urls: /^https:\/\/innovativeresearch\.ca\/.+\.pdf$/,
    // The other results are only in charts, where the numbers aren't next to the parties
    // There are separate samples for some of the provinces.
    read: text => ({
        end: readEnd(text.match(/Field Dates: .{0,60}/)?.[0] ?? ""),
        sample: findAfter(text, /Sample Size: n=(?=[\d,]+ Canadian citizens,)/g, readSample, 20),
        parties: readSentences(text.match(/(?:[^.]+ )?[Aa]mong decided voters[^.]*\./)?.[0] ?? "")
    })
});
