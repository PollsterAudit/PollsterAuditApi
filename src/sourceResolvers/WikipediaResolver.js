import {SourceResolver} from "./SourceResolver.js";
import * as cheerio from "cheerio";
import {
    cleanPollingFirmName,
    createCitation,
    normalizePollingFirmName,
    parseCleanFloat,
    parseDate,
    writeToFile
} from "../utils.mjs";
import {Tabletojson as tabletojson} from "tabletojson";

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
 * The Wikipedia Resolver.
 * This resolver handles extracting data from wikipedia tables.
 *
 * @author FX
 */
export class WikipediaResolver extends SourceResolver {
    constructor(context) {
        super(context,"wikipedia");
    }

    shouldAttemptToGetFromLastDeploy(source) {
        return "locked" in source && source["locked"];
    }

    getSourceKey(source) {
        return source["year"];
    }

    getSources(sourcesObject) {
        return sourcesObject;
    }

    getUrl(source) {
        return source["url"];
    }

    async forEachChunk(source, chunkCallback) {
        if ("chunks" in source) {
            for (const chunk of source["chunks"]) {
                await chunkCallback(chunk);
            }
        } else {
            await chunkCallback(null);
        }
    }

    async processChunkIntoSections(source, key, chunk, sectionCallback) {
        const sectionTables = chunk != null && "sectionTables" in chunk ?
            chunk["sectionTables"] : source["sectionTables"];
        const sourceOptions = chunk != null && "options" in chunk ?
            chunk["options"] : source["options"];
        const manualTimes = chunk != null &&  "manualTimes" in chunk ?
            chunk["manualTimes"] : source["manualTimes"];

        const options = {
            ...sourceOptions,
            forceIndexAsNumber: true,
            stripHtmlFromCells: false // False so that we can extract url's from sources/citations
        };

        // If section table is an object, it means we should rename the sections
        if (!Array.isArray(sectionTables)) {
            for (let sectionId in sectionTables) {
                await sectionCallback({
                    id: sectionId,
                    name: sectionTables[sectionId],
                    options: options,
                    manualTimes: manualTimes
                });
            }
        } else {
            for (const sectionId of sectionTables) {
                await sectionCallback({
                    id: sectionId,
                    name: sectionId,
                    options: options,
                    manualTimes: manualTimes
                });
            }
        }
    }

    async processSection(page, source, year, section, citations) {
        const headings = section.options["headings"];
        let processedTable;
        try {
            const $ = cheerio.load(page.data);
            const table = this.getTableFromWikipediaPage($, section.id, section.options);
            processedTable = await this.processTable(
                $,
                table,
                headings,
                citations,
                ("ignoreColumns" in section.options ? section.options.ignoreColumns : [])
            );
        } catch (error) {
            console.log("Error fetching/processing tables! - " + year + " - " + section.id);
            throw error;
        }
        if (processedTable.length === 0) { // Also prevents publishing an empty table if the page is broken
            throw new Error(`Error fetching tables for year ${year} with sectionId ${section.id}! - no tables!`);
        }
        try {
            const dateIndex = headings.indexOf("Date");
            const processedTables = {};
            const processedTableRanges = {};
            if (section.manualTimes) {
                for (let manualName in section.manualTimes) {
                    const times = section.manualTimes[manualName];
                    let timesFrom = Number.MIN_SAFE_INTEGER;
                    let timesTo = Number.MAX_SAFE_INTEGER;
                    if (times["from"]) {
                        timesFrom = parseDate(times["from"]);
                    }
                    if (times["to"]) {
                        timesTo = parseDate(times["to"]);
                    }
                    let from = Number.MAX_SAFE_INTEGER;
                    let to = Number.MIN_SAFE_INTEGER;
                    const manualTable = [];
                    for (const item of processedTable) {
                        const time = item[dateIndex];
                        if (time <= timesTo && time >= timesFrom) {
                            manualTable.push(item);
                            if (time < from) {
                                from = time;
                            }
                            if (time > to) {
                                to = time;
                            }
                        }
                    }
                    if (manualTable.length === 0) { // The range would be invalid
                        console.warn(`No polls found for ${year} - ${manualName}`);
                        continue;
                    }
                    processedTables[manualName] = manualTable;
                    processedTableRanges[manualName] = [from, to];
                }
            } else {
                let from = Number.MAX_SAFE_INTEGER;
                let to = Number.MIN_SAFE_INTEGER;
                processedTables[section.name] = processedTable;
                processedTable.forEach(element => {
                    let time = element[dateIndex];
                    if (time < from) {
                        from = time;
                    }
                    if (time > to) {
                        to = time;
                    }
                });
                processedTableRanges[section.name] = [from, to];
            }

            for (let tableName in processedTables) {
                const dataTable = processedTables[tableName];
                const data = "{\"headings\": " + JSON.stringify(headings) +
                    ",\"data\":" + JSON.stringify(dataTable, null, null) + " }";
                const id = tableName.toLowerCase().replaceAll(" ", "_");
                const fileName = id + '.json';
                const directory = this.context.mainDirectory + year + "/";
                writeToFile(directory, fileName, data);
                if (!this.context.index[year]) {
                    this.context.index[year] = {};
                }
                this.context.index[year][id] = {
                    "name": tableName,
                    "url": this.context.baseUrl + "v" + this.context.apiVersion + "/" + year + "/" + fileName,
                    "range": processedTableRanges[tableName]
                };
            }
        } catch (error) {
            console.log("Error processing table data!");
            throw error;
        }
    }

    applyFinalChanges() {
        for (let year in this.context.index) {
            let yearElement = this.context.index[year];
            if ("range" in yearElement) {
                continue;
            }
            let from = Number.MAX_SAFE_INTEGER;
            let to = Number.MIN_SAFE_INTEGER;
            for (let period in yearElement) {
                const periodElement = yearElement[period];
                const range = periodElement["range"];
                if (range[0] < from) {
                    from = range[0];
                }
                if (range[1] > to) {
                    to = range[1];
                }
            }
            yearElement["range"] = [from, to];
        }
    }

    /**
     * Gets which column of the table each heading is in
     */
    getColumnIndexes(headings, ignoreColumns = []) {
        const indexes = [];
        for (let column = 0; indexes.length < headings.length; column++) {
            if (!ignoreColumns.includes(column)) {
                indexes.push(column);
            }
        }
        return indexes;
    }

    /**
     * Makes sure that the columns of the table are the ones that we expect. <br>
     * Wikipedia editors can move columns at any time. Without this, we would publish the results under the wrong party.
     */
    validateTableHeadings($, table, headings, ignoreColumns) {
        const names = $(table).find('tr').first().children('th, td').toArray().map(el => {
            const cell = $(el).clone();
            cell.find('style').remove();
            // Remove footnotes, brackets, & formatting - E.x. Margin<br>of error[2] -> marginoferror
            return cell.text().replace(/\[[^\]]*\]|\([^)]*\)|[^\p{L}]/gu, '').toLowerCase();
        });
        this.getColumnIndexes(headings, ignoreColumns).forEach((column, i) => {
            const expected = columnNames[headings[i]] ?? [headings[i].toLowerCase()];
            if (!expected.includes(names[column])) {
                throw new Error(`Expected column ${column} to be '${headings[i]}', but found '${names[column]}'. ` +
                    `The table has probably changed, and the headings within the config need to be updated.`);
            }
        });
    }

    getTableFromWikipediaPage($, headerName, options) {
        // Find the header element that contains the name
        const checkHeaderName = headerName.trim().toUpperCase();
        const header = $('h1, h2, h3, h4, h5, h6')
            .filter((_, el) => $(el).text().trim().toUpperCase() === checkHeaderName);

        if (header.length) {
            let foundHeader = false;

            // Traverse all elements in document order.
            for (let el of $.root().find('h1, h2, h3, h4, h5, h6, table')) {
                if (!foundHeader) {
                    if (el === header[0]) { // Check if this is the header element.
                        foundHeader = true;
                    }
                } else if (el.tagName && el.tagName.toLowerCase() === 'table') {
                    const el2 = $(el);
                    // Prevents the sidebar from being selected, visible in 1980
                    if (!el2.hasClass("sidebar")) {
                        this.validateTableHeadings($, el, options["headings"], options["ignoreColumns"]);
                        return tabletojson.convert($.html(el2), options)[0];
                    }
                }
            }
            throw new Error(`Failed to find a table after the header: ${headerName}`);
        }
        throw new Error(`Header not found: ${headerName}`);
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

    getWikipediaDateAndSourceExt($ref) {
        let sourceExt = null;
        const openUrl = $ref.find('.reference-text span[title]');
        if (openUrl) {
            const openUrlTitle = openUrl.attr('title');
            if (openUrlTitle) {
                const searchParams = new URLSearchParams(openUrlTitle);
                searchParams.forEach((value, key) => {
                    if (key !== "rft.date") {
                        if (sourceExt == null) {
                            sourceExt = {};
                        }
                        sourceExt[key] = value;
                    }
                });
                if (searchParams.get("rft.date") !== null) {
                    return [searchParams.get("rft.date"), sourceExt];
                }
            }
        }
        // Failed to find a valid openUrl, attempt to parse the date from the accessdate. Skip other source extensions
        const accessdate = $ref.find('.reference-text cite .reference-accessdate');
        if (accessdate) {
            const rawText = accessdate.text().trim();
            const cleaned = rawText.replace(/^\.?\s*Retrieved\s*/i, '').trim();
            const time = parseDate(cleaned);
            if (time !== null) {
                return [new Date(time).toISOString().substring(0, 10), sourceExt];
            }
        }

        return [null, sourceExt];
    }

    async processTable($, table, headings, citations, ignoreColumns) {
        const idToUrlMap = {};
        const citationMap = {};
        const directCitationMap = {};

        const columns = this.getColumnIndexes(headings, ignoreColumns);

        // Find references early
        const citationKey = "" + columns[headings.indexOf("Citation")];
        for (let i = 0; i < table.length; i++) {
            const row = table[i];
            if (row) {
                const citation = row[citationKey];
                if (citation) {
                    const $citation = cheerio.load(citation);
                    if ($citation !== null) {
                        const citationText = $citation.text().trim();
                        if (citationText !== null && citationText !== '') {
                            // Find and replace citation reference with url
                            const href = $citation('a[href]').toArray().map(el => $citation(el).attr('href'))
                                .find(href => href.startsWith('#') || this.isExternalLink(href));
                            if (href) {
                                const citationId = href.replace(/^#/, '');
                                if (href === citationId) { // Not using wikipedia citations, using direct link
                                    directCitationMap[i] = href;
                                } else {
                                    if (!(citationId in citationMap)) {
                                        citationMap[citationId] = [];
                                    }
                                    citationMap[citationId].push(i);
                                }
                            }
                        }
                    }
                }
            }
        }

        // Loop through each .references block, and map references to id's
        if (Object.keys(citationMap).length > 0) {
            $('.references').each((_, el) => {
                $(el).children('[id]').each((_, child) => { // Each reference
                    const $child = $(child);
                    const id = $child.attr('id');
                    if (id && citationMap[id]) { // Due to early check, we can skip most of these
                        // Find the href inside .reference-text > cite > a
                        const url = $child.find('.reference-text cite a[href]').toArray()
                            .map(el => $(el).attr('href')).find(href => this.isExternalLink(href));
                        if (url) {
                            const dateAndSourceExt = this.getWikipediaDateAndSourceExt($child);
                            const urlData = [url, dateAndSourceExt[0], dateAndSourceExt[1]];
                            for (const i of citationMap[id]) {
                                idToUrlMap[i] = urlData;
                            }
                        }
                    }
                });
            });
        }

        const newTable = [];
        main : for (let i = 0; i < table.length; i++) {
            const row = table[i];
            // TODO: -1 to account for tables that didn't fully populate all the data. Look at Margin of Error in 2011
            //  https://en.wikipedia.org/wiki/Opinion_polling_for_the_2011_Canadian_federal_election#Pre-campaign%20period
            if (Object.keys(row).length < headings.length - 1) {
                continue; // Invalid table data (usually an info row)
            }

            // Strip remaining HTML from row
            for (const key in row) {
                if (key === citationKey) {
                    continue;
                }
                let $row = cheerio.load("<div>" + row[key] + "</div>");
                row[key] = $row('div').prop('innerText');
            }

            const pollingFirmColumn = columns[headings.indexOf("PollingFirm")];
            const pollingFirm = row["" + pollingFirmColumn];
            if (pollingFirm == null) {
                // TODO: Log, and send a webhook so we can investigate
                console.warn("Polling Firm is null - " + pollingFirmColumn + " - " + JSON.stringify(row));
                continue;
            }

            // TODO: temp fix for wikipedia including the election as the final row v
            if (pollingFirm === "" || pollingFirm.toLowerCase().includes("election")) {
                continue; // Invalid table data (usually an info row)
            }

            let item = [];
            for (let j = 0; j < headings.length; j++) {
                const x = columns[j];
                const heading = headings[j];
                if (heading === "PollingFirm") {
                    const cleanFirmName = cleanPollingFirmName(pollingFirm);
                    item[j] = cleanFirmName;
                    const normalizedFirmName = normalizePollingFirmName(cleanFirmName);
                    if (!this.context.pollsterIndex.includes(normalizedFirmName)) {
                        this.context.pollsterIndex.push(normalizedFirmName);
                    }
                } else if (heading === "Date") {
                    const date = row["" + x];
                    if (date === "") {
                        continue main; // Invalid table data (usually voting results (E.x. 1988))
                    }
                    item[j] = parseDate(date);
                    if (item[j] === null) {
                        console.warn(`Skipping poll with an invalid date: ${pollingFirm} - ${date}`);
                        continue main;
                    }
                } else if (heading === "Citation") {
                    if (i in idToUrlMap) {
                        // Replace citation url
                        const urlData = idToUrlMap[i];
                        item[j] = urlData[0]; // Change row from citation reference to link
                        citations.push(createCitation(urlData[0], urlData[1], urlData[2]));
                    } else if (i in directCitationMap) {
                        item[j] = directCitationMap[i];
                        citations.push(createCitation(directCitationMap[i], null, null));
                    } else {
                        item[j] = "";
                    }
                } else if (heading === "PollingMethod") {
                    item[j] = row["" + x];
                } else {
                    item[j] = parseCleanFloat(row["" + x]);
                }
            }
            newTable.push(item);
        }
        return newTable;
    }
}