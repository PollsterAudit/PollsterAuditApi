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
 */
export function assignIds(polls) {
    const counts = {};
    return polls.toReversed().map(poll => {
        const prefix = getIdPrefix(poll);
        counts[prefix] = (counts[prefix] ?? 0) + 1;
        return { id: prefix + counts[prefix], ...poll };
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
 * Gets the title and publisher of a citation. Wikipedia adds these to its references using the OpenURL format
 */
export function getPublication(sourceExt) {
    const get = (...names) => names.map(name => sourceExt?.[name]?.trim()).find(value => value) ?? null;
    return { title: get("rft.atitle", "rft.btitle"), publisher: get("rft.jtitle", "rft.pub") };
}
