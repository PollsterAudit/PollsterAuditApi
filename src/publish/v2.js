import { getPublication } from "../polls/polls.js";
import { validateSchema } from "../schemas.js";
import { linkLogos } from "./webpages.js";
import { writeJsonToFile } from "../utils.mjs";

function getPoll(poll, result, config) {
    return {
        id: poll.id,
        period: poll.period,
        pollster: poll.pollster,
        pollsterName: config.pollsters.find(pollster => pollster.id === poll.pollster)?.name ??
            poll.sources.find(source => source.raw).raw.pollster,
        dates: poll.dates,
        methods: poll.methods,
        rolling: poll.rolling,
        sample: result.sample,
        marginOfError: result.marginOfError,
        parties: result.parties,
        others: result.others,
        sources: poll.sources.map(({ type, url, citation }) => ({
            type, url, citation: citation ? { url: citation.url, ...getPublication(citation.sourceExt), date: citation.date } : null
        }))
    };
}

/**
 * Publishes every poll, with a separate file for each region. <br>
 * Regional results are never in the same file as the national ones, since their margin of error is much larger. The other
 * questions, such as the approval of leaders, also have their own file.
 *
 * @param countries a list with the config of each country, and a map of its election ids to polls
 */
export function publishV2(countries, { baseUrl, outputDir }) {
    const publish = (schema, path, data) => {
        validateSchema(`v2/${schema}`, data, `/v2/${path}.json`);
        writeJsonToFile(outputDir, `v2/${path}`, data);
        return `${baseUrl}v2/${path}.json`;
    };

    const publishPolls = (config, election, path, region, polls) => {
        const data = polls.flatMap(poll => {
            const result = poll.results.find(result => result.region === region);
            return result ? [getPoll(poll, result, config)] : [];
        }).sort((a, b) => b.dates.end.localeCompare(a.dates.end)); // Some tables on Wikipedia aren't in order
        if (data.length === 0) {
            return null;
        }
        return {
            region,
            url: publish("polls", path, { election: election.id, region, polls: data }),
            count: data.length,
            range: [data.at(-1).dates.end, data[0].dates.end]
        };
    };

    const publishQuestions = (election, path, polls) => {
        const data = polls.filter(({ questions }) => questions?.length > 0)
            .map(({ id, pollster, dates, questions }) => ({ id, pollster, dates, questions }))
            .sort((a, b) => b.dates.end.localeCompare(a.dates.end));
        return data.length > 0 ? {
            url: publish("questions", path, { election: election.id, polls: data }),
            count: data.length,
            range: [data.at(-1).dates.end, data[0].dates.end]
        } : null;
    };

    const index = countries.map(({ config, pollsByElection }) => {
        const { id, name, languages, associations, regions } = config.country;
        const removePrefix = item => item.substring(id.length + 1); // ca-qc -> qc
        const elections = config.elections.flatMap(election => {
            const polls = pollsByElection.get(election.id) ?? [];
            const directory = `${id}/${removePrefix(election.id)}`;
            const main = publishPolls(config, election, `${directory}/polls`, election.region, polls);
            return main ? [{
                id: election.id,
                name: election.name,
                region: election.region,
                date: election.date,
                periods: election.periods.map(({ id, name }) => ({ id, name })),
                polls: main,
                regions: regions.filter(region => region.id !== election.region)
                    .map(region => publishPolls(config, election, `${directory}/regions/${removePrefix(region.id)}`, region.id, polls))
                    .filter(file => file !== null),
                questions: publishQuestions(election, `${directory}/questions`, polls)
            }] : [];
        });
        return {
            id, name, languages, associations, regions,
            parties: publish("parties", `${id}/parties`, { parties: config.parties }),
            pollsters: publish("pollsters", `${id}/pollsters`, { pollsters: linkLogos(config.pollsters, baseUrl) }),
            elections
        };
    });
    publish("index", "index", { countries: index });
}
