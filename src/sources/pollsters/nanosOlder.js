import { parseCleanFloat, parseDate, parseMethods, toIsoDate } from "../../utils.mjs";

const day = 86400000;
const maxDays = 60; // Between two polls in the same table
const month = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";

const names = {
    "ca-lpc": "Liberals?(?: Party(?: of Canada)?)?", "ca-cpc": "Conservatives?(?: Party(?: of Canada)?)?|CP", "ca-ndp": "NDP|New Democratic Party(?: of Canada)?",
    "ca-bq": "BQ|Bloc(?: Qu[eé]b[eé]cois)?", "ca-gpc": "Greens?(?: Party(?: of Canada)?)?", "ca-ppc": "People['’]?s(?: Party(?: of Canada)?)?(?: \\(PPC\\))?"
};
const olderNames = { // Until 2003. The Conservatives didn't exist yet
    "ca-lpc": "Liberals?", "ca-pc": "PC|Progressive Conservatives \\(PCs\\)", "ca-ca": "CA|Canadian Alliance \\(CA\\)", "ca-ndp": "NDP",
    "ca-bq": "BQ|Bloc Quebecois"
};
const optional = ["ca-ppc"]; // Only exists since 2018

const regions = {
    "ca-atlantic": "Atlantic", "ca-qc": "Quebec", "ca-on": "Ontario", "ca-prairies": "Prairies", "ca-west": "West", "ca-bc": "British Columbia|BC"
};
const regionPattern = new RegExp(Object.values(regions).join("|"), "g");

// We don't know how much is new. They interview more people on the last nights of a campaign, and Wikipedia has that
const rolling = { new: null, of: null };

// Gets a date from its month, day and year, which can be from different parts of the text
function getDate(month, date, year) {
    const time = parseDate(`${month?.slice(0, 3)} ${date}, ${year}`);
    // Otherwise April 31 would be May 1
    return time !== null && new Date(time).getUTCDate() === Number(date) ? time : null;
}

/**
 * Finds the numbers of each party. Fails if one is missing or there twice, since it would be another table
 *
 * @param pattern the regex after the name of a party. The first group is a list of numbers
 */
function getRows(text, names, pattern) {
    const found = {};
    for (const [id, name] of Object.entries(names)) {
        const rows = [...text.matchAll(new RegExp(`(?<![\\p{L}-])(?:${name})${pattern}`, "gu"))];
        if (optional.includes(id) && !new RegExp(name, "u").test(text)) {
            continue;
        }
        if (rows.length !== 1) {
            throw new Error(`Expected a single result for ${id}, but found ${rows.length}`);
        }
        found[id] = rows[0][1].match(/\d+(?:\.\d+)?|-+/g).map(value => value.startsWith("-") ? null : Number(value));
    }
    return found;
}

// Can be more than 100, since the oldest reports only have whole numbers
function addsUp(results, min = 95) {
    const total = Object.values(results).reduce((a, b) => a + b, 0);
    return total >= min && total <= 102;
}

/**
 * Finds the results of each party
 *
 * @param column which number to use, starting at 0
 */
function getResults(text, names, pattern, column = 0) {
    const results = Object.fromEntries(Object.entries(getRows(text, names, pattern)).map(([id, values]) => {
        if (typeof values[column] !== "number") {
            throw new Error(`Couldn't find a result for ${id}`);
        }
        return [id, values[column]];
    }));
    if (!addsUp(results)) {
        throw new Error("The results don't add up");
    }
    return results;
}

/**
 * Finds the results of each region in a table that starts with the whole country. Every row needs to have all of the
 * columns, otherwise we wouldn't know which one is missing
 *
 * @param header the names of the regions
 * @param samples how many people answered, for each column
 * @param options.column which poll to use, if there's more than one for each region
 * @param options.polls how many polls there are for each region
 * @param options.others how many other groups there are after the regions
 */
function getRegions(header, rows, samples, parties, { column = 0, polls = 1, others = 0 } = {}) {
    const ids = (header.match(regionPattern) ?? []).map(name => Object.keys(regions).find(id => new RegExp(regions[id]).test(name)));
    const columns = (ids.length + 1) * polls + others;
    let values;
    try {
        values = Object.entries(getRows(rows, names, row));
    } catch {
        return [];
    }
    // The results of the country make sure that it's the right table
    if (new Set(ids).size !== ids.length || values.some(([id, row]) => row.length !== columns || row[column] !== parties[id])) {
        return [];
    }
    return ids.map((region, i) => {
        const index = (i + 1) * polls + column;
        return {
            region, sample: samples.length === columns ? parseCleanFloat(samples[index]) : null, marginOfError: null,
            parties: Object.fromEntries(values.filter(([, row]) => row[index] !== null).map(([id, row]) => [id, row[index]])), others: null
        };
    }).filter(({ parties }) => addsUp(parties, 90)); // Some leave out the other parties, which was up to 7% in Quebec
}

const getSamples = text => [...text.matchAll(/n ?= ?(\d[\d,]*)/gi)].map(([, sample]) => sample);

const row = "\\*?(?: \\([^)]*\\))* %? ?((?:(?:\\d+(?:\\.\\d+)?|-+)(?: ?%)?(?: |$))+)";

/**
 * Gets the sample size and the margin of error for everyone. Some also have those for the people who decided, which is
 * another pair. <br>
 * Rolling polls also have how many people they want to interview, but it's never exactly that many. So don't use those
 */
function getSample(text) {
    const people = "(\\d[\\d,]*)";
    const margin = "(?:to within )?[±+]? ?(\\d\\.\\d)";
    const match = [
        `random (?:telephone )?(?:survey|sample) of ${people} (?:Canadians|respondents) (?:is|are) accurate ${margin}`,
        `total of ${people} telephone interviews .{0,200}?accurate ${margin}`,
        `random telephone sample of ${people} Canadians, .{0,250}?aggregate survey results is ${margin}`
    ].map(pattern => text.match(new RegExp(pattern))).find(match => match);
    return { sample: match ? parseCleanFloat(match[1]) : null, marginOfError: match ? Number(match[2]) : null };
}

// Gets the last day from a sentence - E.x. completed between May 24 and 29, 2011
function getEndOfInterviews(text) {
    const match = text.match(new RegExp(`between (${month}) \\d+(?:st|nd|rd|th)? (?:and|to) (?:(${month}) )?(\\d+)(?:st|nd|rd|th)? ?, (\\d{4})`, "i"));
    return match ? getDate(match[2] ?? match[1], match[3], match[4]) : null;
}

/**
 * The reports from 2005 to 2013 have a table with two polls for each region. The newest one is usually last, but not in
 * 2010. The other one can also be the last election. Wikipedia often uses the same report for both polls
 */
function parseTable(text) {
    const table = text.match(/Canada Atlantic.*?(?= (?:Margin of error|Accuracy) )/)?.[0] ?? "";
    const columns = [...table.matchAll(new RegExp(`(?<!\\w)(?:(${month}) ?(\\d+)|(\\d{4})-?(\\d{2})|Election|E-Day)(?!\\w)`, "g"))];
    const published = text.match(new RegExp(`(${month}) (\\d+) ?, (\\d{4})`));
    const interviewed = getEndOfInterviews(text);
    const latest = interviewed ?? (published && getDate(...published.slice(1)));
    const isRepeated = columns.length >= 4 && columns.length % 2 === 0 && columns.every(([text], i) => text.replace(" ", "") === columns[i % 2][0].replace(" ", ""));
    if (latest === null || !isRepeated) {
        throw new Error("Couldn't find the date");
    }
    const times = columns.slice(0, 2).map(([, month, date, year, number]) => {
        if (year) { // Only has the month
            return interviewed !== null && toIsoDate(interviewed).startsWith(`${year}-${number}`) ? interviewed : null;
        }
        const time = month ? [0, 1].map(years => getDate(month, date, new Date(latest).getUTCFullYear() - years))
            .find(time => time !== null && time <= latest) : undefined;
        return time !== undefined && latest - time <= maxDays * day ? time : null;
    });
    const last = Math.max(...times); // null is 0
    const column = times.indexOf(last);
    const older = times[1 - column];
    if (last === 0 || older === last || (interviewed !== null && last !== interviewed)) {
        throw new Error("Couldn't find the date");
    }
    const rows = table.slice(columns.at(-1).index + columns.at(-1)[0].length);
    const isRolling = /three[- ]day rolling/i.test(text);
    let people = { sample: null, marginOfError: null };
    if (!isRolling) {
        people = getSample(text);
    } else if (/\(N ?= ?\d[\d,]* Canadians/.test(text)) {
        const sample = parseCleanFloat(text.match(/\(N ?= ?(\d[\d,]*) Canadians/)[1]);
        const [, usual, margin] = text.match(/sample comprised of (\d[\d,]*) interviews\..{0,150}?margin of accuracy is ±(\d\.\d)/) ?? [];
        // This sentence stays the same when they interview more people
        people = { sample, marginOfError: usual && Math.abs(sample / parseCleanFloat(usual) - 1) < 0.01 ? Number(margin) : null };
    }
    const getPoll = (time, column) => {
        const parties = getResults(rows, names, row, column);
        return {
            end: toIsoDate(time), rolling: null, sample: null, marginOfError: null, parties,
            regions: getRegions(table.slice(0, columns[0].index), rows, getSamples(table), parties, { column, polls: 2 })
        };
    };
    return {
        ...getPoll(last, column), ...people, rolling: isRolling ? rolling : null,
        ...(older !== null ? { earlier: [getPoll(older, 1 - column)] } : {})
    };
}

/**
 * The reports from 2015 to 2024 have a table with older results, where the first column is the newest one
 */
function parseSummary(text) {
    const weekly = text.match(new RegExp(`(?:Weekly Tracking,|period) ending (${month}) (\\d+)(?:st|nd|rd|th)?, (\\d{4})`));
    const nightly = text.match(/voters \(([^)]*), (\d{4})\)/); // E.x. September 29th, 30th, and October 1st, 2015
    const end = weekly ? getDate(...weekly.slice(1)) : nightly ? getDate(nightly[1].match(new RegExp(month, "g"))?.at(-1),
        nightly[1].match(/\d+/g)?.at(-1), nightly[2]) : getEndOfInterviews(text);
    const table = [
        /Ballot This week.*?12 Month Low (.*?) Preferred Prime Minister/, // 2016 and later
        /Ballot Data Summary: .*?12 Month Low Ballot(.*?) Undecided/, // The 2015 campaign
        /Data Summary (?:Ballot )?This Week.*?12 Month Average (?:Ballot )?((?:Liberal|Conservative|NDP) .*?) (?:Party Consider|The Nanos)/ // Before it
    ].map(pattern => text.match(pattern)?.[1]).find(table => table);
    // It only has some of the parties in 2015
    const summary = text.match(/Ballot [–-] .*?(?= (?:• )?(?:Accessible|Vote) )/)?.[0] ?? "";
    if (end === null || !table) {
        throw new Error("Couldn't find the " + (table ? "date" : "results"));
    }
    const isPublic = !table.includes("Available to Subscribers"); // The table is empty after the 2019 election
    const parties = isPublic ? getResults(table, names, row) : getResults(summary, names, " at (\\d+\\.\\d+)\\.? per ?cent");
    const mentioned = [...summary.matchAll(/\d+\.\d+/g)].map(([value]) => Number(value));
    const isClear = (id, value) => mentioned.length < 3 || mentioned.includes(value) || !new RegExp(names[id]).test(summary);
    return {
        end: toIsoDate(end), rolling: nightly && !weekly ? rolling : { new: 1, of: 4 }, ...getSample(text), parties,
        chart: Object.fromEntries(Object.entries(parties).map(([id, value]) => [id, isClear(id, value) ? value : null]))
    };
}

// The nightly reports of a campaign, except for the last one. That one has a result for each night and for all of them
function parseCampaign(text) {
    const ending = text.match(new RegExp(`(?:Field|tracking|average),? ending (?:\\w+day )?(${month}) (\\d+)(?:st|nd|rd|th)?, (\\d{4})`, "i"));
    const end = ending && getDate(...ending.slice(1));
    // 2019, 2021, and 2025
    const [table] = text.match(/Liberal %(?:(?!Undecided|Liberal).)*Other %(?: ?[\d.]+)+(?! ?[\d.]| Undecided)/) ??
        text.match(/Latest Nightly Tracking .*?Other/) ?? text.match(/Ballot – by region .*?Other/) ?? [];
    if (!end || !table) {
        throw new Error("Couldn't find the " + (end ? "results" : "date"));
    }
    const people = text.match(new RegExp(`survey, (${month}) \\d+ (?:to|and) (?:(${month}) )?(\\d+), (\\d{4}), n=(\\d[\\d,]*), accurate (\\d\\.\\d)`));
    if (people && getDate(people[2] ?? people[1], people[3], people[4]) !== end) {
        throw new Error("Found two different dates");
    }
    // In 2021 it's in there twice, and those aren't always the same. The other table also has undecided voters
    const [details] = [...text.matchAll(/The Liberal Party of Canada %.*?Other/g)].flatMap(([table]) => {
        try {
            return [getResults(table, names, row)];
        } catch {
            return [];
        }
    });
    const parties = getResults(table, names, row);
    // In 2019 and 2021 most of them don't have the regions
    const tables = [...text.matchAll(/Canada ((?:\(n=|Atlantic Quebec).*?)((?:Liberal|Conservative) .*?Other)/g)].map(([, header, rows]) => {
        const [, unweighted] = header.split("Unweighted"); // Those don't have one for the whole country
        return getRegions(header, rows, unweighted ? [null, ...getSamples(unweighted)] : getSamples(header), parties);
    })
        .concat([...text.matchAll(/(Atlantic Quebec Ontario Prairies British Columbia) Male Female((?: \d+ (?:to \d+|plus))+) Unwgt N ((?:\d+ )+)Wgt N [\d ]+((?:The )?Liberal .*?Other)/g)]
            .map(([, header, ages, samples, rows]) =>
                getRegions(header, rows, samples.trim().split(" "), parties, { others: 2 + ages.match(/to|plus/g).length })));
    return {
        end: toIsoDate(end), rolling, parties, chart: details ?? null, regions: tables.find(regions => regions.length > 0) ?? [],
        ...(people ? { sample: parseCleanFloat(people[5]), marginOfError: Number(people[6]) } : getSample(text))
    };
}

// The first reports are press releases, or a single page with a chart
function parseRelease(text) {
    const end = getEndOfInterviews(text);
    const results = text.match(/THE BALLOT.*?(?=Target Groups)/)?.[0] ?? text.match(/among decided voters puts .*?\./)?.[0];
    if (end === null || !results) {
        throw new Error("Couldn't find the " + (end ? "results" : "date"));
    }
    const names = /Canadian Alliance|(?<!\w)CA \d/.test(results) ? olderNames : null;
    if (!names) {
        throw new Error("Unknown parties");
    }
    return { end: toIsoDate(end), rolling: null, ...getSample(text), parties: getResults(results, names, "(?: at)? (\\d+)%") };
}

/**
 * Reads the results from the reports before March 2024, and the ones from a campaign
 *
 * @param text all of the text
 * @return the report. regions has the results of each region, and earlier has the other polls in it that have an exact date
 */
export function parseOlderReport(text) {
    text = text.replaceAll("‐", "-");
    // The last report of a campaign. They all end on the same day, and Wikipedia usually has the one from a single night
    if (/one day (?:sample|survey|april)|\(1 day\)|day \d+(?:st|nd|rd|th) only \w+day \d+/i.test(text)) {
        throw new Error("There's more than one result for this day");
    }
    const parse = /Data Summary/.test(text) ? parseSummary : /Ballot – by region|Latest Nightly Tracking|Unwgt N/.test(text) ? parseCampaign :
        /Canada Atlantic/.test(text) ? parseTable : parseRelease;
    const report = parse(text);
    return {
        ...report,
        methods: parseMethods(text.match(/RDD dual frame (.{0,60}?) survey/)?.[1]) ?? parseMethods(text.match(/random telephone|telephone interviews/)?.[0]),
        chart: report.chart ?? null
    };
}
