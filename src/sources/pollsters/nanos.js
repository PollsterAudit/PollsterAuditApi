import axios from "axios";
import { extractText, getDocumentProxy } from "unpdf";
import { parseOlderReport } from "./nanosOlder.js";
import { checkQuestions, getParty } from "./questions.js";
import { getLines, getPages } from "./tables.js";
import { parseCleanFloat, parseDate, parseMethods, toIsoDate, userAgent } from "../../utils.mjs";

const uploadDate = /\/(\d{4})\/(\d{2})\/[^/]+$/;
// They had other names and websites before, and Wikipedia often links to the copy on the Internet Archive. The last one had the
// files of nanos.co during the 2019 campaign
const websites = ["nanos.co/wp-content/uploads", "nanosresearch.com", "sesresearch.com",
    "secureservercdn.net/198.71.233.47/823.910.myftpupload.com/wp-content/uploads"].map(website => website.replaceAll(".", "\\.")).join("|");
const reportUrl = new RegExp(`^(?:https?://web\\.archive\\.org/web/\\d+[a-z_]*/)?https?://(?:www\\.)?(?:${websites})/[^?#]+\\.pdf$`, "i");

// How the summary writes each party
const parties = {
    "ca-lpc": /Liberals at (\d+\.\d)/g,
    "ca-cpc": /Conservatives at (\d+\.\d)/g,
    "ca-ndp": /NDP at (\d+\.\d)/g,
    "ca-bq": /(?:Bloc|BQ) at (\d+\.\d)/g,
    "ca-gpc": /Greens?(?: Party)? at (\d+\.\d)/g,
    "ca-ppc": /People.?s Party(?: of Canada)?(?: \(PPC\))? at (\d+\.\d)/g
};
const sampleSize = /ending (\w+ \d+)(?:, (\d{4}))? ?, n ?= ?(\d[\d,]*), accurate (\d+\.\d) percentage points/i;
// The order that the chart has them in
const chartOrder = Object.keys(parties);

/**
 * Finds the date that a report ended on. Some reports don't mention the year, so it's based on when it was uploaded
 */
function getEndDate(date, year, url) {
    if (year) {
        return parseDate(`${date}, ${year}`);
    }
    const [, uploadYear, uploadMonth] = url.match(uploadDate) ?? [];
    if (!uploadYear) {
        return null;
    }
    const time = parseDate(`${date}, ${uploadYear}`);
    // Reports from the end of December are uploaded in January
    return time >= Date.UTC(uploadYear, uploadMonth) ? parseDate(`${date}, ${uploadYear - 1}`) : time;
}

/**
 * Gets the numbers next to the lines of the ballot chart.
 *
 * @return the numbers by party, or null if there isn't one for each party. It leaves some out when two are the same
 */
function getChart(pages) {
    const page = pages.find(page => /Ballot – LONG TERM(?! - )/i.test(page));
    const labels = page?.match(/RANK\](.*?)0\.0 10\.0/)?.[1].match(/\d+\.\d/g) ?? [];
    const values = labels.filter((label, i) => label !== labels[i - 1]).map(Number); // Some are there multiple times
    return values.length === chartOrder.length ? Object.fromEntries(chartOrder.map((id, i) => [id, values[i]])) : null;
}

// Since March 2024. Reports from a campaign also have the sample size like this, but not the summary
function isWeekly(pages) {
    const text = pages.join(" ").replace(/\s+/g, " ");
    return sampleSize.test(text) && /federal ballot tracking has/.test(text);
}

// Every page has the date and the sample size. In 2024, some of the first pages still had the ones from an older report
function getMostCommon(matches) {
    const groups = [...Map.groupBy(matches, ([, ...details]) => details.join(" ")).values()];
    return groups.sort((a, b) => b.length - a.length)[0]?.[0] ?? null;
}

/**
 * Reads the national results from the text of a weekly report
 *
 * @param pages the text of each page
 */
export function parseReport(pages, url) {
    pages = pages.map(page => page.replace(/\s+/g, " "));
    const text = pages.join(" ");
    const details = getMostCommon([...text.matchAll(new RegExp(sampleSize, "gi"))]);
    const summary = text.match(/federal ballot tracking has .*?\.(?= [A-Z])/)?.[0];
    if (!details || !summary) {
        throw new Error("Couldn't find the " + (details ? "results" : "date and sample size"));
    }
    const end = getEndDate(details[1], details[2], url);
    if (end === null) {
        throw new Error("Invalid date: " + details[1]);
    }
    const results = {};
    for (const id in parties) {
        const matches = [...summary.matchAll(parties[id])];
        if (matches.length !== 1) {
            throw new Error(`Expected a single result for ${id}, but found ${matches.length}`);
        }
        results[id] = Number(matches[0][1]);
    }
    const samples = [...text.matchAll(/random (?:telephone )?survey of (\d[\d,]*) Canadians is accurate/g)].map(([, sample]) => sample);
    const total = Object.values(results).reduce((a, b) => a + b);
    if (total < 90 || total > 100.5) {
        throw new Error("The results don't add up");
    }
    return {
        end: toIsoDate(end),
        // The first reports after the 2025 election were a "hybrid telephone and online random survey"
        methods: parseMethods(text.match(/RDD dual frame (.{0,60}?) survey/)?.[1]),
        // Some have two different numbers, and we don't know which one is right
        sample: samples.every(sample => sample === details[3]) ? parseCleanFloat(details[3]) : null,
        marginOfError: Number(details[4]),
        parties: results,
        chart: getChart(pages)
    };
}

const getQuestion = page => page.match(/Question: (.*?[?\]])(?: ?\[[^\]]*\])*(?= ?[\d*]| ?$)/)?.[1].trim() ?? null;

// Creates a question where the only group is everyone
function createQuestion(topic, text, sample, answers, unit = "percent") {
    return {
        topic, subject: null, text, unit, multiple: unit === "index",
        answers: answers.map(([name]) => ({ name, party: topic === "issues" ? null : getParty(name), net: false })),
        groups: [{ type: "all", name: "Total", region: null, sample, weighted: null, values: answers.map(([, value]) => value) }]
    };
}

/**
 * Reads the chart with the most important issues. It has two bars for each issue, and the second one is from this week. <br>
 * From 2025-06-06 to 2025-09-05 the names of the issues are drawn instead of written, so those can't be read
 */
function getIssues(items, sample) {
    const lines = getLines(items);
    const text = lines.map(line => line.text).join(" ");
    const getCenter = item => item.x + item.width / 2;
    const values = items.filter(({ text }) => /^\d+[.,]\d$/.test(text)).sort((a, b) => getCenter(a) - getCenter(b));
    const axis = items.find(({ text }) => text === "0");
    if (!axis || values.length !== 20) {
        return null;
    }
    const issues = [];
    // The names are below the axis, and above the names of the weeks
    const names = items.filter(({ text, y }) => y < axis.y && y > axis.y - 45 && !/^\d/.test(text) && !/^(?:January|February|March|April|May|June|July|August|September|October|November|December) \d/.test(text));
    for (let i = 0; i < values.length; i += 2) {
        const center = (getCenter(values[i]) + getCenter(values[i + 1])) / 2;
        const name = names.filter(name => Math.abs(getCenter(name) - center) < 34).sort((a, b) => b.y - a.y || a.x - b.x)
            .map(({ text }) => text).join(" ");
        issues.push([name, Number(values[i + 1].text.replace(",", "."))]);
    }
    const isSorted = issues.every(([, value], i) => i === 0 || value <= issues[i - 1][1]); // Always sorted by this week
    const used = issues.map(([name]) => name).join(" ").split(" ").length;
    return isSorted && used === names.map(({ text }) => text).join(" ").split(" ").length ?
        createQuestion("issues", text.match(/(What is your most important NATIONAL issue of concern\?)/)?.[1] ?? null, sample, issues) : null;
}

// Adds who's missing from the summary, or gives null if it doesn't match the chart. It ends with the people who are unsure
function getLeaders(answers, chart) {
    // The first summaries don't have the leader of the Bloc
    if (chart.length === 7 && answers.length === 5 && !answers.some(([name]) => name === "Blanchet")) {
        answers = [...answers, ["Blanchet", chart[3]]];
    }
    const total = answers.reduce((total, [, value]) => total + value, chart.at(-1));
    return answers.every(([, value]) => chart.includes(value)) && chart.length === answers.length + 1 && Math.abs(total - 100) <= 1 ?
        [...answers, ["Unsure", chart.at(-1)]] : null;
}

/**
 * Reads the other questions of a weekly report. <br>
 * The summary also has who people would consider voting for, and the qualities of the leaders. Those never change, and still
 * mention leaders from 2021, so never use them.
 *
 * @param pages the text of each page
 * @param positions the text of each page, with where it is
 */
export function parseQuestions(pages, positions, sample) {
    pages = pages.map(page => page.replace(/\s+/g, " "));
    const text = pages.join(" ");
    const questions = [];
    const issues = positions.find((_, i) => /WEEKLY TOP (?:TEN )?ISSUES/i.test(pages[i]));
    questions.push(issues && getIssues(issues, sample));

    // The summary has the names, and the chart has the people who are unsure
    const leaders = text.match(/Preferred Prime Minister ?–.*?unsure/)?.[0] ?? "";
    const first = leaders.match(/has (?:Mark )?(\p{Lu}\p{Ll}+) as the preferred choice as PM at (\d+\.\d)/u);
    const others = [...leaders.matchAll(/(\p{Lu}[\p{L}/-]+) \((\d+\.\d) ?%\)/gu)];
    const page = pages.find(page => /PREFERRED PM – LONG TERM/i.test(page));
    const chart = page?.match(/LEADERS\](.*?)0\.0 10\.0/)?.[1].match(/\d+\.\d/g)?.map(Number) ?? [];
    // Some values are in there twice, but two leaders can also have the same one
    const answers = first && others.length > 0 ? [chart, chart.filter((value, i) => value !== chart[i - 1])]
        .map(chart => getLeaders([first, ...others].map(([, name, value]) => [name, Number(value)]), chart))
        .find(answers => answers !== null) : null;
    if (answers) {
        questions.push(createQuestion("preferred-pm", getQuestion(page), sample, answers));
    }

    const index = text.match(/Nanos Party Power Index ?–.*?(?=Qualities)/)?.[0] ?? "";
    const names = { Liberal: /Liberals at (\d+\.\d)/, Conservative: /Conservatives at (\d+\.\d)/, NDP: /NDP with (\d+\.\d)/,
        Bloc: /BQ (\d+\.\d)/, Green: /Greens (\d+\.\d)/, "People's Party": /People.s Party (\d+\.\d)/ };
    const values = Object.entries(names).map(([name, pattern]) => [name, Number(index.match(pattern)?.[1])]);
    const indexChart = pages.find(page => /PARTY POWER INDEX – LONG TERM/i.test(page))?.match(/leadership qualities\. ?(.*?)0 10 20/)?.[1]
        .match(/\d+\.\d/g)?.map(Number) ?? [];
    // The text can be mixed up. The order is only different for these two
    const order = ["Liberal", "Conservative", "NDP", "Green", "Bloc", "People's Party"];
    values.forEach((value, i) => {
        if (Number.isNaN(value[1]) && indexChart.length === order.length) {
            values[i] = [value[0], indexChart[order.indexOf(value[0])]];
        }
    });
    if (values.every(([, value]) => indexChart.includes(value)) && values.length - new Set(values.map(([, value]) => value)).size <= 1) {
        questions.push(createQuestion("power-index", "The Nanos Party Power Index is based on the national ballot, which party individuals would " +
            "consider voting for, the top two choices for Prime Minister, and whether each party leader has good leadership qualities", sample, values, "index"));
    }
    return questions.filter(question => question);
}

/**
 * Nanos Research publishes a report every week, with 4 weeks of interviews. It was called SES Research until 2007. <br>
 * They're copyrighted, but Nanos said on 2026-12-22 that we can use their data as long as it's from the same link as on
 * Wikipedia. compare.js checks that. The numbers from any other report can only be compared, so never save those. <br>
 * There are also reports for subscribers, so never look for files that aren't linked.
 */
export const nanos = {
    id: "nanos",
    name: "Nanos",
    rolling: { new: 1, of: 4 },
    parserVersion: 2, // Increase this whenever parseReport changes, so that every report gets compared again

    /**
     * Checks if this is the url of a national report. Wikipedia also links to other things, such as SharePoint
     */
    isReport(url) {
        return reportUrl.test(url) && !/special|convention/i.test(url);
    },

    /**
     * Gets the urls of the national reports in their posts, from newest to oldest
     */
    async getReports(source) {
        const { data } = await axios.get(source.url, { timeout: 30000, headers: { "User-Agent": userAgent } });
        const links = data.flatMap(post => [...post.content.rendered.matchAll(/href="([^"]+)"/g)].map(match => match[1]));
        const urls = [...new Set(links)].filter(url => this.isReport(url));
        if (urls.length === 0) {
            throw new Error("No reports found"); // They probably moved
        }
        return urls;
    },

    async downloadReport(url) {
        const { data } = await axios.get(url, {
            timeout: 60000, headers: { "User-Agent": userAgent }, responseType: "arraybuffer", maxContentLength: 50_000_000
        });
        return new Uint8Array(data);
    },

    async parse(file, url) {
        const { text } = await extractText(await getDocumentProxy(file.slice(), { verbosity: 0 }));
        return isWeekly(text) ? parseReport(text, url) : { ...parseOlderReport(text.join(" ").replace(/\s+/g, " ")), hasQuestions: false };
    },

    async parseQuestions([file], report) {
        if (report.hasQuestions === false) {
            return { questions: [], problems: [] }; // The older ones have other charts
        }
        const { text } = await extractText(await getDocumentProxy(file.slice(), { verbosity: 0 }));
        return checkQuestions(parseQuestions(text, await getPages(file), report.sample), report.parties);
    }
};
