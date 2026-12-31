/**
 * Creates an id from a name - E.x. Forum Research Inc. -> forum-research-inc
 */
export function toSlug(name) {
    return name.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")
        .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unnamed";
}

/**
 * Gets the start of a poll's id, which is everything except for the number
 */
export function getIdPrefix(poll) {
    const pollster = poll.pollster ?? "unknown-" + toSlug(poll.sources.find(source => source.raw).raw.pollster);
    return `${poll.election}/${pollster}/${poll.dates.end}/`;
}

/**
 * Gives every poll an id. The polls have to be from newest to oldest. <br>
 * Counts from the oldest to the newest, since new polls get added to the top. Otherwise adding a poll would change the
 * id of another one.
 *
 * @param numberPrefix added before the number. Polls that only have regional results use r, otherwise they would change the
 * ids of the national ones
 */
export function assignIds(polls, numberPrefix = "") {
    const counts = {};
    return polls.toReversed().map(poll => {
        const prefix = getIdPrefix(poll);
        counts[prefix] = (counts[prefix] ?? 0) + 1;
        return { id: prefix + numberPrefix + counts[prefix], ...poll };
    }).reverse();
}

/**
 * Gets the period that a date is in, or null if there isn't one
 */
export function getPeriod(election, date) {
    const period = election.periods.length === 1 ? election.periods[0] : election.periods.find(({ from, to }) =>
        (from || to) && (!from || date >= from) && (!to || date <= to));
    return period?.id ?? null;
}

/**
 * Gets the result for everyone who gets to vote, or null if the poll only has regional results
 */
export function getMainResult(poll, election) {
    return poll.results.find(result => result.region === election.region) ?? null;
}

/**
 * Adds regional results to the polls that they're from. <br>
 * Wikipedia has a separate table for each region, and doesn't say which polls are the same. So they need the same pollster,
 * day, and citation. Anything else stays separate, since pollsters also do polls in a single region.
 *
 * @return the polls, followed by the regional ones that aren't part of them
 */
export function combinePolls(polls, regionalPolls) {
    const getKey = poll => {
        const citation = poll.sources.find(source => source.type === "wikipedia")?.citation;
        return citation && poll.pollster ? JSON.stringify([poll.election, poll.pollster, poll.dates.end, citation]) : null;
    };
    const combined = [...polls];
    for (const poll of regionalPolls) {
        const key = getKey(poll);
        const matches = key === null ? [] : combined.flatMap((other, i) => getKey(other) === key ? [i] : []);
        const other = combined[matches[0]];
        const isSame = matches.length === 1 &&
            !poll.results.some(({ region }) => other.results.some(result => result.region === region));
        if (isSame) {
            combined[matches[0]] = {
                ...other,
                methods: other.methods ?? poll.methods,
                rolling: other.rolling ?? poll.rolling,
                results: [...other.results, ...poll.results]
            };
        } else {
            combined.push(poll);
        }
    }
    return combined;
}

/**
 * Gets the title and publisher of a citation. Wikipedia adds these to its references using the OpenURL format. Without it,
 * the title is the whole text of the reference
 */
export function getPublication(sourceExt) {
    const get = (...names) => names.map(name => sourceExt?.[name]?.trim()).find(value => value) ?? null;
    return { title: get("rft.atitle", "rft.btitle", "text"), publisher: get("rft.jtitle", "rft.pub") };
}
