// Saves a trimmed copy of the Wikipedia pages that we use, so that the tests don't need the network.
// Run it after adding a page to the config, or when a page has something new that should be tested:
//   npm run save-pages -- 2026         only this page, use the id of the election for other countries. Saves all of them by default
//   npm run save-pages -- 2026 ~/dir   use ~/dir/2026.html instead of downloading it
// Then run `UPDATE_EXPECTED=1 npm test` and check what changed within test/expected/
import fs from "node:fs";
import axios from "axios";
import * as cheerio from "cheerio";
import { findTable } from "../../src/sources/wikipedia.js";
import { getPages } from "./pages.js";

const maxRows = 25; // For each table. Unusual rows are always kept

// Describes what's unusual about a row, so that the first one of each kind is kept
function getShape($, row) {
    return $(row).children().toArray().map(cell => $(cell).text().replace(/\[[^\]]*]/g, "[]").trim()
        .replace(/\d[\d,.]*/g, "9").replace(/\p{L}{4,}/gu, "word")).join("|")
        + [...new Set($(row).find("a").toArray().map(a => ($(a).attr("href") ?? "").split(/[/#]/)[0]))].join();
}

function trimTable($, table) {
    const rows = table.find("tr").toArray();
    const shapes = new Set();
    let spannedRows = 0;
    rows.forEach((row, i) => {
        const cells = $(row).children().toArray();
        const spans = cells.map(cell => parseInt($(cell).attr("rowspan") ?? "1"));
        const isSpecial = spannedRows > 0 || cells.some(cell => $(cell).is("[rowspan], [colspan]"));
        spannedRows = Math.max(spannedRows - 1, ...spans.map(span => span - 1));
        const shape = getShape($, row);
        const isNew = !shapes.has(shape) && shapes.size < maxRows;
        shapes.add(shape);
        const isSampled = i <= 5 || i >= rows.length - 3 || i % 20 === 0; // Spread out, so that every period has polls
        if (!isSpecial && !isNew && !isSampled && rows.length > maxRows) {
            $(row).remove();
        }
    });
}

export function trimPage(html, tables) {
    const $ = cheerio.load(html);
    $("style, script, link, sup.noprint").remove();
    const output = [`<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${$("title").text()}</title></head><body>`];
    const references = new Set();
    let lastHeaders = "";
    for (const options of tables) {
        const table = $(findTable($, options));
        trimTable($, table);
        table.find("*").addBack().removeAttr("style data-sort-value data-mw-deduplicate title typeof");
        table.find('a[href^="#"]').each((_, a) => references.add($(a).attr("href").substring(1)));
        // Tables in the same section stay below the same header
        const headers = (options.within ? `<h2>${options.within}</h2>\n` : "") + `<h3>${options.section}</h3>`;
        if (headers !== lastHeaders) {
            output.push(headers);
        }
        lastHeaders = headers;
        output.push($.html(table).replace(/\n\s*\n/g, "\n"));
    }
    output.push('<ol class="references">');
    $(".references").children("[id]").each((_, reference) => {
        if (references.has($(reference).attr("id"))) {
            $(reference).find("*").removeAttr("style data-mw-deduplicate");
            output.push($.html(reference));
        }
    });
    output.push("</ol>", "</body></html>");
    return output.join("\n") + "\n";
}

const [onlyName, directory] = process.argv.slice(2);
for (const { name, url, tables } of getPages()) {
    if (onlyName && onlyName !== "all" && onlyName !== name) {
        continue;
    }
    const html = directory ? fs.readFileSync(`${directory}/${name}.html`, "utf8") :
        (await axios.get(url, { headers: { "User-Agent": "PollsterAuditBot/1.0" }, timeout: 60000 })).data;
    fs.writeFileSync(new URL(`${name}.html`, import.meta.url), trimPage(html, tables));
    console.log(`Saved ${name}`);
}
