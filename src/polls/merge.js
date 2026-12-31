const day = 86400000;
const maxDays = 2;
const maxDifference = 0.5;

// Finds the parties that both have, but with different numbers
function getDifferences(a, b) {
    const differences = [];
    for (const result of a.results) {
        const other = b.results.find(({ region }) => region === result.region);
        for (const id in other?.parties ?? {}) {
            const [first, second] = [result.parties[id] ?? null, other.parties[id]];
            // Rounded, since 40.5 - 40 can be slightly more than 0.5
            if (first !== null && second !== null && Math.round(Math.abs(first - second) * 1000) / 1000 > maxDifference) {
                differences.push({ region: result.region, party: id, values: [first, second] });
            }
        }
    }
    return differences;
}

function getDaysBetween(a, b) {
    return Math.abs(Date.parse(a.dates.end) - Date.parse(b.dates.end)) / day;
}

/**
 * Finds which polls are the same. Never matches two polls from the same list. <br>
 * They need the same pollster, at most 2 days between them, and nearly the same numbers. Rolling polls need to end on
 * the same day, since two releases in a row can have the same numbers. <br>
 * If each list only has one poll for that day, then it's always the same poll. Any differences are then a mistake.
 *
 * @return a list of [poll, other, differences]
 */
export function matchPolls(polls, others) {
    const matches = [];
    const used = new Set();
    // Without a region that both have, there's nothing to compare. So a national poll can't match a regional one
    const hasSameRegion = (a, b) => a.results.some(({ region }) => b.results.some(result => result.region === region));
    const isSameElection = (a, b) => a.election === b.election && a.pollster !== null && a.pollster === b.pollster &&
        hasSameRegion(a, b);
    const match = (poll, other, differences = []) => {
        used.add(poll).add(other);
        matches.push([poll, other, differences]);
    };
    // Then the numbers are different, but it's still that one
    const hasSameDay = poll => others.some(other => !used.has(other) && isSameElection(poll, other) && getDaysBetween(poll, other) === 0);
    // Closest dates first, otherwise a poll could take the match of another one
    for (let days = 0; days <= maxDays; days++) {
        for (const poll of polls) {
            const other = used.has(poll) ? undefined : others.find(other => !used.has(other) &&
                isSameElection(poll, other) && getDaysBetween(poll, other) === days &&
                (days === 0 || (!poll.rolling && !other.rolling && !hasSameDay(poll))) && getDifferences(poll, other).length === 0);
            if (other) {
                match(poll, other);
            }
        }
    }
    for (const poll of polls) {
        const isSameDay = other => isSameElection(poll, other) && poll.dates.end === other.dates.end;
        const candidates = others.filter(isSameDay);
        if (!used.has(poll) && candidates.length === 1 && !used.has(candidates[0]) &&
            polls.filter(isSameDay).length === 1) {
            match(poll, candidates[0], getDifferences(poll, candidates[0]));
        }
    }
    return matches;
}

// Uses the values from the poll, and fills in what's missing using the other one
function mergePoll(poll, other) {
    const results = poll.results.map(result => {
        const otherResult = other.results.find(({ region }) => region === result.region);
        if (!otherResult) {
            return result;
        }
        const parties = { ...otherResult.parties };
        for (const id in result.parties) {
            parties[id] = result.parties[id] ?? parties[id] ?? null;
        }
        return {
            region: result.region,
            sample: result.sample ?? otherResult.sample,
            marginOfError: result.marginOfError ?? otherResult.marginOfError,
            parties,
            others: result.others ?? otherResult.others
        };
    });
    const otherResults = other.results.filter(({ region }) => !results.some(result => result.region === region));
    return {
        ...poll,
        dates: { ...poll.dates, start: poll.dates.start ?? other.dates.start },
        methods: poll.methods ?? other.methods,
        rolling: (poll.rolling?.of ? poll.rolling : other.rolling) ?? poll.rolling, // Some only know that it's rolling
        results: [...results, ...otherResults],
        sources: [...poll.sources, ...other.sources]
    };
}

/**
 * Merges the polls from Wikipedia with the ones from the pollsters. The numbers from the pollster always win
 *
 * @return the polls from newest to oldest, and the matches that don't have the same numbers
 */
export function mergePolls(wikipediaPolls, pollsterPolls) {
    const matches = matchPolls(pollsterPolls, wikipediaPolls);
    const merged = new Map(matches.map(([poll, other]) => [other, mergePoll(poll, other)]));
    const matched = new Set(matches.map(([poll]) => poll));
    const polls = wikipediaPolls.map(poll => merged.get(poll) ?? poll);

    // Add the polls that Wikipedia doesn't have yet, before the first poll which isn't newer
    for (const poll of pollsterPolls.filter(poll => !matched.has(poll)).toReversed()) {
        const index = polls.findIndex(other => other.period === poll.period && other.dates.end <= poll.dates.end);
        polls.splice(index === -1 ? polls.length : index, 0, poll);
    }

    // The ids of pollsters stay the same, so change the other one if both use it
    const ids = new Set(pollsterPolls.map(poll => poll.id));
    const isFromPollster = poll => poll.sources[0].type === "pollster";
    return {
        polls: polls.map(poll => {
            if (isFromPollster(poll)) {
                return poll;
            }
            let id = poll.id;
            for (let number = 1; ids.has(id); number++) {
                id = id.replace(/\d+$/, String(number));
            }
            ids.add(id);
            return { ...poll, id };
        }),
        conflicts: matches.filter(([, , differences]) => differences.length > 0)
    };
}
