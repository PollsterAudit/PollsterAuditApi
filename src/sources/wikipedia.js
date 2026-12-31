import axios from "axios";
import * as cheerio from "cheerio";
import { Tabletojson as tabletojson } from "tabletojson";
import {
    cleanPollingFirmName,
    normalizePollingFirmName,
    parseCleanFloat,
    parseDate,
    parseMethods,
    parseRolling,
    removeFootnotes,
    toIsoDate,
    userAgent
} from "../utils.mjs";
import { assignIds, getPeriod, getPublication } from "../polls/polls.js";
import { Source } from "./Source.js";

// What the columns are called within the wikipedia tables. Every other heading is a party, which use their abbreviation
const columnNames = {
    "PollingFirm": ["pollingfirm"],
    "Date": ["lastdateofpolling", "lastdayofsurvey"],
    "Citation": ["link", "source"],
    "Others": ["other", "others"],
    "MarginOfError": ["marginoferror", "me"],
    "SampleSize": ["samplesize", "sample"],
    "PollingMethod": ["pollingmethod", "type"]
};

/**
 * Finds the table below a header.
 *
 * @param options.section the header right above the table
 * @param options.within a header before that one, needed if the page has multiple sections with the same name
 * @param options.table which table to use if the section has multiple, starting at 1
 * @param options.region the region that the table is for, if it isn't a national one
 */
export function findTable($, { section, within, table = 1, region }) {
    const elements = $("h1, h2, h3, h4, h5, h6, table").toArray()
        .filter(el => !$(el).hasClass("sidebar")); // Visible in 1980
    const findHeader = (name, start) => {
        const index = elements.findIndex((el, i) => i >= start && el.tagName !== "table" &&
            $(el).text().trim().toUpperCase() === name.trim().toUpperCase());
        if (index === -1) {
            throw new Error(`Header not found: ${name}`);
        }
        return index + 1;
    };
    const start = findHeader(section, within ? findHeader(within, 0) : 0);
    // Every region has the same columns, so if its table gets removed we would use the one from the next region
    const next = region ? elements.findIndex((el, i) => i >= start && el.tagName !== "table") : -1;
    const element = elements.slice(start, next === -1 ? undefined : next).filter(el => el.tagName === "table")[table - 1];
    if (!element) {
        throw new Error(`Failed to find a table after the header: ${section}`);
    }
    return element;
}

/**
 * This source handles extracting polls from wikipedia tables.
 *
 * @author FX
 */
export class WikipediaSource extends Source {
    /**
     * @param pages the pages that were already downloaded, since multiple sources can use the same one
     */
    constructor(pages = new Map()) {
        super(1);
        this.pages = pages;
    }

    getId() {
        return "wikipedia";
    }

    getUsedConfig(source, config) {
        return {
            source,
            election: config.elections.find(election => election.id === source.election),
            parties: config.parties.map(({ id, abbreviations }) => ({ id, abbreviations })),
            pollsters: config.pollsters.map(({ id, name, alternatives }) => ({ id, name, alternatives }))
        };
    }

    async getPolls(source, config) {
        if (!this.pages.has(source.url)) {
            this.pages.set(source.url, axios.get(source.url, {
                timeout: 60000, // Otherwise a stalled connection would hang until the workflow gets cancelled
                headers: { "User-Agent": userAgent }
            }));
        }
        return this.parse((await this.pages.get(source.url)).data, source, config);
    }

    /**
     * Gets the polls from a page
     */
    parse(html, source, config) {
        return assignIds(this.getTablePolls(html, source, config));
    }

    /**
     * Gets a poll for each row, in the order of the tables. They don't have an id yet
     */
    getTablePolls(html, source, config) {
        const $ = cheerio.load(html);
        const election = config.elections.find(election => election.id === source.election);
        const pollsterIds = new Map(config.pollsters.flatMap(pollster =>
            [pollster.name, ...(pollster.alternatives ?? [])].map(name => [normalizePollingFirmName(name), pollster.id])));
        const retrieved = toIsoDate(Date.now());

        return source.tables.flatMap(options => {
            const { table, columns } = this.getTable($, options, config.parties);
            const rows = this.parseTable($, table, columns, options);
            if (rows.length === 0) { // Also prevents publishing an empty table if the page is broken
                throw new Error(`No polls found under ${options.section}`);
            }
            const partyIds = options.headings.filter(heading => !(heading in columnNames));
            return rows.map(({ values, citation, position }) => {
                const end = toIsoDate(values.Date.time);
                const period = options.period ?? getPeriod(election, end);
                if (period === null) {
                    throw new Error(`The poll from ${values.PollingFirm} on ${end} isn't in any period`);
                }
                const method = values.PollingMethod ?? null;
                return {
                    election: election.id,
                    period,
                    pollster: pollsterIds.get(normalizePollingFirmName(values.PollingFirm)) ?? null,
                    dates: { start: null, end, precision: values.Date.precision },
                    methods: parseMethods(method),
                    rolling: parseRolling(method, values.SampleSize),
                    results: [{
                        region: options.region ?? election.region,
                        sample: parseCleanFloat(values.SampleSize),
                        marginOfError: parseCleanFloat(values.MarginOfError),
                        parties: Object.fromEntries(partyIds.map(id => [id, parseCleanFloat(values[id])])),
                        others: parseCleanFloat(values.Others)
                    }],
                    sources: [{
                        type: "wikipedia",
                        url: source.url,
                        retrieved,
                        position,
                        citation,
                        raw: { pollster: values.PollingFirm, method }
                    }]
                };
            });
        });
    }

    /**
     * Finds the table below a header, and which column of it has each heading
     */
    getTable($, options, parties) {
        const element = findTable($, options);
        return {
            columns: this.getColumns($, element, options, parties),
            table: tabletojson.convert($.html(element), {
                forceIndexAsNumber: true,
                stripHtmlFromCells: false // False so that we can extract url's from sources/citations
            })[0] ?? [] // Missing if the table only has headings
        };
    }

    /**
     * Finds which column has each heading, using the first row of the table that has multiple cells. <br>
     * Wikipedia editors can move columns at any time. Without this, we would publish the results under the wrong party.
     */
    getColumns($, table, { section, headings, names: customNames = {} }, parties) {
        // Remove footnotes, brackets, & formatting - E.x. Margin<br>of error[2] -> marginoferror
        const normalize = text => text.replace(/\[[^\]]*\]|\([^)]*\)|[^\p{L}]/gu, "").toLowerCase();
        const rows = $(table).find("tr").toArray().map(row => $(row).children("th, td").toArray());
        const names = (rows.find(cells => cells.length > 1) ?? []).map(el => {
            const cell = $(el).clone();
            cell.find("style").remove();
            return normalize(cell.text());
        });
        const columns = {};
        for (const heading of headings) {
            const expected = customNames[heading] ? [normalize(customNames[heading])] : columnNames[heading] ??
                [normalize(parties.find(party => party.id === heading).abbreviations[0])];
            const matches = names.flatMap((name, i) => expected.includes(name) ? [i] : []);
            if (matches.length !== 1) {
                throw new Error(`Expected a single column for '${heading}' under ${section}, but found ` +
                    `${matches.length}. The table has probably changed, its columns are: ${names.join(", ")}`);
            }
            columns[heading] = matches[0];
        }
        return columns;
    }

    /**
     * Checks if this link is an actual source.
     * Citations can also link to wikipedia articles, usually the one for the newspaper that published an offline source
     */
    isExternalLink(href) {
        if (!/^(https?:)?\/\//i.test(href) || !URL.canParse(href, "https://en.wikipedia.org")) {
            return false;
        }
        const hostname = new URL(href, "https://en.wikipedia.org").hostname;
        return hostname !== "wikipedia.org" && !hostname.endsWith(".wikipedia.org");
    }

    /**
     * Gets the date and extra details of a reference
     */
    getReferenceDetails($ref) {
        let sourceExt = null;
        const openUrlTitle = $ref.find('.reference-text span[title]').attr('title');
        if (openUrlTitle) {
            const searchParams = new URLSearchParams(openUrlTitle);
            searchParams.forEach((value, key) => {
                if (key !== "rft.date") {
                    sourceExt ??= {};
                    sourceExt[key] = value;
                }
            });
            if (searchParams.get("rft.date")) {
                return { date: searchParams.get("rft.date"), sourceExt };
            }
        }
        // Failed to find a valid openUrl, attempt to parse the date from the accessdate
        const rawText = $ref.find('.reference-text cite .reference-accessdate').text().trim();
        const time = parseDate(rawText.replace(/^\.?\s*Retrieved\s*/i, ''));
        return { date: time === null ? null : toIsoDate(time), sourceExt };
    }

    /**
     * Gets the citation of a row, or null if it doesn't link to a source
     */
    getCitation($, cell, references) {
        if (!cell) {
            return null;
        }
        // Links without a title have no text, Wikipedia shows them as a number using css
        const $cell = cheerio.load(cell);
        // The first one that has a link, otherwise the first offline source. Cells can also link to notes, which have neither
        let offline = null;
        for (const href of $cell('a[href]').toArray().map(el => $cell(el).attr('href'))) {
            if (this.isExternalLink(href)) { // Not using wikipedia citations, using direct link
                return { url: href, date: null };
            }
            const citation = href.startsWith('#') ? this.getReference($, references.get(href.substring(1))) : null;
            if (citation?.url) {
                return citation;
            }
            offline ??= citation;
        }
        return offline;
    }

    /**
     * Gets the citation from an entry in the list of references, or null if it isn't a source. The url is null if it's
     * offline, which most of the older ones are
     */
    getReference($, reference) {
        // Find the link inside .reference-text > cite > a
        const $ref = $(reference);
        const url = $ref.find('.reference-text cite a[href]').toArray()
            .map(el => $(el).attr('href')).find(href => this.isExternalLink(href)) ?? null;
        const { date, sourceExt } = this.getReferenceDetails($ref);
        if (!url && !getPublication(sourceExt).title) {
            // Some are only text, which always has the year. Notes don't - E.x. Le Soleil, 11 November 1988
            const text = $ref.find('.reference-text').text().replace(/\s+/g, " ").trim();
            return /\b(19|20)\d{2}\b/.test(text) ? { url: null, date: null, sourceExt: { text } } : null;
        }
        return { url, date, ...(sourceExt ? { sourceExt } : {}) };
    }

    /**
     * Gets the text of every cell that we use, for each row that has a poll
     */
    parseTable($, table, columns, { hasClient }) {
        const rows = [];
        const headingCount = Object.keys(columns).length;
        const references = new Map($(".references").children("[id]").toArray().map(el => [$(el).attr("id"), el]));
        table.forEach((row, position) => {
            // TODO: -1 to account for tables that didn't fully populate all the data. Look at Margin of Error in 2011
            //  https://en.wikipedia.org/wiki/Opinion_polling_for_the_2011_Canadian_federal_election#Pre-campaign%20period
            if (Object.keys(row).length < headingCount - 1) {
                return; // Invalid table data (usually an info row)
            }

            const values = {};
            for (const heading in columns) {
                const cell = row[String(columns[heading])];
                // Strip remaining HTML from the cell
                values[heading] = cell === undefined || heading === "Citation" ? cell :
                    cheerio.load("<div>" + cell + "</div>")("div").prop("innerText");
            }

            if (values.PollingFirm == null) {
                console.warn("Polling Firm is null - " + JSON.stringify(row));
                return;
            }
            // TODO: temp fix for wikipedia including the election as the final row v
            // Some tables have the election in another column, and nothing as the pollster - E.x. – | —N/a
            if (/^\W*(n\/a)?$/i.test(removeFootnotes(values.PollingFirm)) ||
                /election|voting result/i.test(values.PollingFirm)) {
                return; // Invalid table data (usually an info row)
            }
            if (values.Date === "") {
                return; // Invalid table data (usually voting results (E.x. 1988))
            }
            const time = parseDate(values.Date);
            if (time === null) {
                console.warn(`Skipping poll with an invalid date: ${values.PollingFirm} - ${values.Date}`);
                return;
            }
            // Dates without a day use the first day of the month - E.x. April 1945
            const precision = /^\p{L}+\.?,?\s+\d{4}\b/u.test(values.Date.trim()) ? "month" : "day";
            values.Date = { time, precision };
            values.PollingFirm = cleanPollingFirmName(hasClient ? values.PollingFirm.split("/")[0] : values.PollingFirm);
            rows.push({ values, position, citation: this.getCitation($, values.Citation, references) });
        });
        return rows;
    }
}
