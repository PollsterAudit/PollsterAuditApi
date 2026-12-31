import { getMainResult } from "../polls/polls.js";
import { validateSchema } from "../schemas.js";
import { linkLogos } from "./webpages.js";
import { writeJsonToFile, writeToFile } from "../utils.mjs";

// The names to use when a poll doesn't come from Wikipedia
const methodNames = {
    "telephone": "Telephone",
    "ivr": "IVR",
    "online": "Online",
    "text": "Text",
    "in-person": "In person",
    "mail": "Mail"
};

function getRow(poll, election, headings, config) {
    const result = getMainResult(poll, election);
    const wikipedia = poll.sources.find(source => source.type === "wikipedia");
    return headings.map(heading => {
        switch (heading) {
            case "PollingFirm":
                return wikipedia?.raw.pollster ?? config.pollsters.find(({ id }) => id === poll.pollster).name;
            case "Date":
                return Date.parse(poll.dates.end);
            case "Citation":
                return wikipedia ? wikipedia.citation?.url ?? "" : poll.sources[0].url;
            case "Others":
                return result.others;
            case "MarginOfError":
                return result.marginOfError;
            case "SampleSize":
                return result.sample;
            case "PollingMethod":
                return wikipedia ? wikipedia.raw.method :
                    (poll.methods ?? []).map(method => methodNames[method]).join("/") + (poll.rolling ? " (rolling)" : "");
            default:
                return result.parties[heading] ?? null;
        }
    });
}

function getRange(ranges) {
    const times = ranges.flat();
    return [Math.min(...times), Math.max(...times)];
}

function getParties(config) {
    // Without the ones that only have regional results
    const headings = new Set((config.sources.wikipedia ?? []).flatMap(source => source.tables).flatMap(table => table.headings));
    return config.parties.filter(party => headings.has(party.id)).map(({ id, ...party }) => party);
}

function getPollsters(config, abbreviations) {
    return config.pollsters.map(({ id, name, active, country, associations, possibleBias, ...pollster }) => ({
        name,
        active,
        canadian: country === config.country.id,
        cric: associations.includes("cric"),
        ...pollster,
        ...(possibleBias ? {
            possibleBias: possibleBias.map(bias => bias.party ? { ...bias, party: abbreviations[bias.party] } : bias)
        } : {})
    }));
}

/**
 * Publishes the national results of Canadian federal elections. <br>
 * /v1/ is frozen, anything new goes into /v2/.
 *
 * @param pollsByElection a map of election ids to polls
 * @return the index
 */
export function publishV1(config, pollsByElection, { baseUrl, outputDir }) {
    const directory = outputDir + "v1/";
    const abbreviations = Object.fromEntries(config.parties.map(party => [party.id, party.abbreviations[0]]));
    const index = {};
    const citations = {};
    for (const [electionId, polls] of pollsByElection) {
        const election = config.elections.find(({ id }) => id === electionId);
        const year = election.v1Year;
        const source = config.sources.wikipedia?.find(source => source.election === electionId);
        if (year === undefined || !source) {
            continue;
        }
        index[year] = {};
        for (const period of election.periods) {
            const periodPolls = polls.filter(poll => poll.period === period.id && getMainResult(poll, election));
            if (periodPolls.length === 0) { // The range would be invalid
                console.warn(`No polls found for ${year} - ${period.name}`);
                continue;
            }
            const { headings } = source.tables.find(table => table.period === period.id) ??
                source.tables.find(table => !table.period);
            const names = headings.map(heading => abbreviations[heading] ?? heading);
            const data = periodPolls.map(poll => getRow(poll, election, headings, config));
            validateSchema("v1/period", { headings: names, data }, `/v1/${year}/${period.id}.json`);
            // The spaces are only there to keep these files the same as before
            writeToFile(`${directory}${year}/`, `${period.id}.json`,
                `{"headings": ${JSON.stringify(names)},"data":${JSON.stringify(data)} }`);
            index[year][period.id] = {
                "name": period.name,
                "url": `${baseUrl}v1/${year}/${period.id}.json`,
                "range": getRange(data.map(row => row[headings.indexOf("Date")]))
            };
        }
        index[year]["range"] = getRange(Object.values(index[year]).map(period => period.range));
        citations[year] = {
            "wikipedia": {
                [source.url]: polls.filter(poll => getMainResult(poll, election)).flatMap(poll => poll.sources)
                    .filter(source => source.type === "wikipedia" && source.citation?.url)
                    .map(source => source.citation)
            }
        };
    }
    const files = {
        index,
        citations,
        parties: getParties(config),
        pollsters: linkLogos(getPollsters(config, abbreviations), baseUrl)
    };
    for (const name in files) {
        validateSchema(`v1/${name}`, files[name], `/v1/${name}.json`);
        writeJsonToFile(directory, name, files[name], true);
    }
    return index;
}
