import * as cheerio from "cheerio";
import { getDocumentProxy } from "unpdf";

const cell = /^(?:<? ?\d{1,3}(?:,?\d{3})*(?:\.\d+)? ?%?|[-–—*])$/;
const minColumns = 3;
const maxHeaderLines = 6;
// These are above the names of multiple columns
const groupTitles = /^(?:gender|age|age groups?|regions?|province|education|(?:annual )?(?:household )?income|race|social class|(?:federal )?vote intention|generation|children in household|age x gender|disinformation index|column %|language|party support|20\d\d (?:federal )?(?:election|vote).*|satisfaction with.*|(?:satisfaction with )?carney['’]s government)$/i;
const change = /^(?:[-+−–] ?\d+(?:\.\d+)?%?|=|-|[▲▼].*)$/; // Since the last poll
const changeTitle = /^(?:Gap|Change|Chg\.?)$/;
const mark = /^(?:-{2,}|\+{1,4})$/; // Which groups are different from the others - E.x. ++++
const ignored = /^(?:T|H|HE|SP|BO|EX)$/; // Hidden text in the tables of Angus Reid

/**
 * Gets the text of each page in a pdf, with where it's positioned. y is from the bottom
 */
export async function getPages(file) {
    const pdf = await getDocumentProxy(file.slice(), { verbosity: 0 });
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number);
        const { items } = await page.getTextContent();
        pages.push(items.filter(item => item.str?.trim() && !ignored.test(item.str.trim())).map(item => ({
            text: item.str.trim().replace(/\s+/g, " "), x: item.transform[4], y: item.transform[5], width: item.width
        })));
        page.cleanup();
    }
    return pages;
}

const getCenter = item => item.x + item.width / 2;

/**
 * Splits the text of a page into lines, from top to bottom
 */
export function getLines(items, maxDifference = 3) {
    const lines = [];
    for (const item of items.toSorted((a, b) => b.y - a.y)) {
        const line = lines.at(-1);
        if (line && line.y - item.y <= maxDifference) {
            line.items.push(item);
        } else {
            lines.push({ y: item.y, items: [item] });
        }
    }
    return lines.map(({ y, items }) => {
        items.sort((a, b) => a.x - b.x);
        const end = items.findLastIndex(({ text }) => cell.test(text)) + 1;
        const first = items.slice(0, end).findLastIndex(({ text }) => !cell.test(text)) + 1;
        // The label can also be a number - E.x. from 1 to 5
        const start = first === 0 && end > 4 && items[1].x - items[0].x > (items[end - 1].x - items[1].x) / (end - 2) * 2.5 ? 1 : first;
        const isRow = end - start >= minColumns && items.slice(end).every(({ text }) => change.test(text));
        return {
            y, items,
            text: items.map(({ text }) => text).join(" "),
            label: isRow ? joinText(items.slice(0, start)) : null,
            cells: isRow ? items.slice(start, end) : []
        };
    });
}

// Joins text that was split over multiple lines - E.x. Work-|ing, $50K-|<$100K, Conn/|Ulster
function joinText(items) {
    let text = "";
    for (const item of items) {
        const isWord = /\p{L}-$/u.test(text) && /^\p{Ll}/u.test(item.text);
        text = isWord ? text.slice(0, -1) + item.text : /[-–/]$/.test(text) ? text + item.text : `${text} ${item.text}`;
    }
    return text.replace(/^[.… ]+/, "").trim();
}

/**
 * Reads the number of a cell. Some use a dash instead of 0, but it can also mean that there's no answer
 */
export function parseCell(text) {
    return /\d/.test(text) ? Number(text.replace(/[<,% ]/g, "")) : null;
}

// Whether both lines have the same columns
function isAligned(cells, columns) {
    const gap = Math.min(...columns.slice(1).map((x, i) => x - columns[i]));
    return cells.length === columns.length && cells.every((cell, i) => Math.abs(getCenter(cell) - columns[i]) < gap / 2);
}

// Finds the text that's above each other, which is the name of a column
function getClusters(items) {
    const clusters = [];
    for (const item of items.toSorted((a, b) => a.x - b.x)) {
        const end = item.x + item.width;
        const cluster = clusters.find(({ items }) => items.some(other => {
            const overlap = Math.min(end, other.x + other.width) - Math.max(item.x, other.x);
            const isNext = overlap > -1.5 && Math.abs(item.y - other.y) < 5 && Math.abs(item.y - other.y) > 0.1; // E.x. 13|th
            return isNext || (Math.abs(item.y - other.y) > 1 && overlap > Math.min(item.width, other.width) * 0.4);
        }));
        if (cluster) {
            cluster.items.push(item);
        } else {
            clusters.push({ items: [item] });
        }
    }
    return clusters.map(({ items }) => {
        const start = Math.min(...items.map(({ x }) => x));
        return { items, center: (start + Math.max(...items.map(({ x, width }) => x + width))) / 2 };
    }).sort((a, b) => a.center - b.center);
}

/**
 * Gets the name of each column from the lines above the first row
 *
 * @return the names, or null if it's not clear which one belongs to which column. The first one can be empty, since some
 * don't have a name above the total
 */
function readHeader(lines, columns) {
    const gaps = columns.slice(1).map((x, i) => x - columns[i]);
    const gap = Math.min(...gaps);
    const isColumn = item => getCenter(item) > columns[0] - gaps[0] * 0.9 && getCenter(item) < columns.at(-1) + gaps.at(-1) * 0.55;
    // Finds which name belongs to which column, or null if it isn't clear
    const match = titles => {
        const clusters = getClusters(titles);
        const missing = columns.length - clusters.length;
        if (missing !== 0 && missing !== 1) {
            return null;
        }
        // They can be next to the numbers instead of above them, but always by the same amount
        const offsets = clusters.map(({ center }, i) => center - columns[i + missing]);
        if (Math.max(...offsets) - Math.min(...offsets) > Math.max(gap, 20) || (missing === 1 && Math.abs(offsets[0]) > gaps[0] / 2)) {
            return null;
        }
        const names = clusters.map(({ items }) => joinText(items.toSorted((a, b) => Math.round(b.y - a.y) || a.x - b.x)));
        return missing === 1 ? ["", ...names] : names;
    };
    let names = null;
    let titles = [];
    let last = null;
    for (const { y, items } of lines.slice(-maxHeaderLines).reverse()) {
        const inColumns = items.filter(isColumn);
        // Some have a letter for each column, to show which groups are different
        const found = inColumns.length > 3 && inColumns.every(({ text }) => /^[A-Z]$/.test(text)) ? [] : inColumns;
        // The text above the table is a lot wider than a column
        if (found.some(({ width, text }) => width > gap * 3 && text.length > 25) || (last !== null && y - last > (names ? 16 : 45))) {
            break;
        }
        titles = [...titles, ...found.filter(({ text }) => !groupTitles.test(text) && !/^[-+]+$/.test(text))];
        last = y;
        const matched = match(titles);
        if (names && !matched) {
            break;
        }
        names = matched;
    }
    return names;
}

const isBase = label => /weighted|wtd\)|^total:|^base\b|interviews|^n ?=|^all respondents$|sample size|\bfrequency\b/i.test(label);

// Removes the columns with how much it changed since the last poll
function removeChanges(items) {
    const titles = items.filter(({ text }) => changeTitle.test(text));
    return items.filter(item => !titles.some(title => item === title ||
        (item.y < title.y && title.y - item.y < 450 && Math.abs(getCenter(item) - getCenter(title)) < 12 && change.test(item.text))));
}

// Some have three lines for each answer: the amount of people, their percentage, and which groups are different
function removeCounts(lines) {
    const isPercent = ({ cells }) => cells.some(({ text }) => text.includes("%"));
    const letters = /^(?:[A-Z]{1,15}\*{0,2}|\*{1,2})$/;
    lines = lines.filter(({ cells, items, y }, i) => cells.length > 0 || !items.every(({ text }) => letters.test(text)) ||
        !lines.slice(0, i).some(line => isPercent(line) && line.y - y < 20));
    return lines.filter((line, i) => {
        const next = lines.slice(i + 1).find(({ cells }) => cells.length > 0);
        if (line.cells.length === 0 || isPercent(line) || isBase(line.label) || !next || !isPercent(next)) {
            return true;
        }
        next.label = `${line.label} ${next.label}`.trim();
        return false;
    });
}

// Adds the text above and below a row to its label, if it's closer to that row than another row would be
function joinLabels(lines, rowHeight) {
    const rows = lines.filter(({ cells }) => cells.length > 0);
    for (const line of lines.filter(({ cells }) => cells.length === 0)) {
        // The numbers can be between two lines of the label
        const getDistance = row => row && isLeftOf(line, row) ? Math.abs(row.cells[0].y - line.y) : Infinity;
        const above = rows.findLast(row => row.y > line.y);
        const below = rows.find(row => row.y < line.y);
        const isAbove = getDistance(above) <= getDistance(below);
        const row = isAbove ? above : below;
        if (getDistance(row) < rowHeight * 0.75 && !isBase(row.label)) {
            (isAbove ? row.after ??= [] : row.before ??= []).push(line);
            line.isUsed = true;
        }
    }
    for (const row of rows.filter(({ before, after }) => before || after)) {
        const label = row.label ? [{ text: row.label }] : [];
        row.label = joinText([...row.before ?? [], ...label, ...row.after ?? []]);
    }
    lines.splice(0, lines.length, ...lines.filter(({ isUsed }) => !isUsed));
}

// The names of columns are short, and there's a lot of them
const isHeader = ({ items }) => items.length >= 4 && items.reduce((total, { text }) => total + text.length, 0) / items.length < 9;

// Some leave out the cells that are 0. Those are added to the row, using the columns of the longest row around it
function fillRows(lines) {
    let rows = [];
    const fill = () => {
        const longest = rows.reduce((a, b) => b.cells.length > a.cells.length ? b : a, { cells: [] }).cells;
        const columns = longest.map(getCenter);
        const gap = Math.min(...columns.slice(1).map((x, i) => x - columns[i]));
        for (const row of rows.filter(({ cells }) => cells.length < columns.length && cells.length >= columns.length * 0.4)) {
            const cells = columns.map(x => row.cells.find(cell => Math.abs(getCenter(cell) - x) < gap / 2));
            if (cells.filter(cell => cell).length === row.cells.length) {
                row.cells = cells.map((cell, i) => cell ?? { text: "", x: columns[i], width: 0 });
            }
        }
        rows = [];
    };
    for (const line of lines) {
        if (line.cells.length > 0) {
            rows.push(line);
        } else if (isHeader(line)) {
            fill();
        }
    }
    fill();
}

const isLeftOf = ({ items }, row) => items.at(-1).x + items.at(-1).width < getCenter(row.cells[0]);

/**
 * Finds the tables on a page of a pdf, using where the numbers are
 *
 * @param hasBasesBelow if the sample sizes are below the answers. Otherwise, they're for the next table
 * @param base the sample sizes at the end of the previous page. Some tables have them on another page
 * @return a list of tables with their columns, rows, bases (the sample sizes), heading, and the text around them
 */
export function readTables(items, { hasCounts = false, hasBasesBelow = false, base = null } = {}) {
    items = removeChanges(items);
    let lines = getLines(items).filter(({ items }) => !items.some(({ text }) => mark.test(text)));
    if (hasCounts) {
        lines = removeCounts(lines);
    }
    // These mark the small groups, and aren't an answer
    lines = lines.filter(({ label, cells }) => label || cells.length === 0 || !cells.every(({ text }) => /^\*+$/.test(text)));
    const rowLines = lines.filter(({ cells }) => cells.length > 0);
    const gaps = rowLines.slice(1).map((line, i) => rowLines[i].y - line.y).sort((a, b) => a - b);
    const rowHeight = gaps[Math.floor(gaps.length / 2)] ?? 10;

    joinLabels(lines, rowHeight);
    fillRows(lines);

    const tables = [];
    let table = null;
    let above = [];
    let bases = base ?? [];
    let texts = [];
    const start = (columns, names, heading) => {
        table = { columns, names, heading, rows: [], bases, texts };
        bases = [];
        texts = [];
        tables.push(table);
    };
    for (const line of lines) {
        const { label, cells } = line;
        if (cells.length === 0) {
            const isLabel = table && getCenter(line.items[0]) < table.columns[0] && line.items.at(-1).x + line.items.at(-1).width < table.columns[0];
            above.push({ ...line, isLabel });
            if (!isHeader(line)) {
                texts.push(line.text);
            }
            continue;
        }
        const columns = cells.map(getCenter);
        const isSame = table && isAligned(cells, table.columns);
        const headerLines = above.filter(line => !line.isLabel);
        const names = readHeader(headerLines, columns);
        const hasHeader = names !== null || headerLines.some(isHeader); // Never use the names of another table for this one
        // The first table can have a heading too, below the names of its columns
        const lastHeader = above.findLastIndex(isHeader);
        const labels = above.filter((line, i) => line.isLabel || (hasHeader && lastHeader !== -1 && i > lastHeader && isLeftOf(line, { cells })))
            .map(line => line.text);
        if (isBase(label) && cells.every(({ text }) => !text.includes("%"))) {
            if (hasHeader && (!table || table.rows.length > 0 || !isSame)) {
                start(columns, names, labels.at(-1) ?? null);
                above = [];
            } else if (table?.rows.length > 0) {
                above = above.filter(line => !line.isLabel);
                table = { ...table, isEnded: true };
            }
            (table && (table.rows.length === 0 || (hasBasesBelow && isSame)) ? table.bases : bases).push({ label, values: cells.map(({ text }) => parseCell(text)) });
            continue;
        }
        if (!table || table.isEnded || !isSame || hasHeader) {
            if (table && !hasHeader && isAligned(cells, table.columns)) {
                start(table.columns, table.names, labels.at(-1) ?? null);
            } else {
                start(columns, names, labels.at(-1) ?? null);
            }
        } else if (labels.length > 0 && table.rows.length > 0) {
            const { columns, names, bases: sameBases } = table;
            start(columns, names, labels.at(-1));
            table.bases = table.bases.length > 0 ? table.bases : sameBases;
        } else if (labels.length > 0) {
            table.heading ??= labels.at(-1);
        }
        above = [];
        table.rows.push({ label, values: cells.map(({ text }) => parseCell(text)) });
    }
    return {
        tables: tables.filter(({ names, rows }) => names && rows.length > 0).map(({ columns, rows, ...table }) =>
            ({ ...table, rows: rows.map(({ label, values }) => ({ label, values })) })),
        base: bases, // For the next page
        text: lines.filter(line => line.cells.length === 0 && !isHeader(line)).map(({ text }) => text).join(" ")
    };
}

const tableMark = "\uE000"; // Isn't used in any text

/**
 * Finds the tables of a webpage, with the text between each one and the table before it
 */
export function readHtmlTables(html, selector = "body") {
    const $ = cheerio.load(html);
    $("script, style, noscript").remove();
    const article = $(selector).first();
    const clean = text => text.replace(/\s+/g, " ").trim();
    const elements = article.find("table").toArray().filter(table => $(table).parents("table").length === 0);
    const tables = elements.map(table => {
        const rows = $(table).find("tr").toArray().map(row => $(row).find("th, td").toArray().map(cell => clean($(cell).text())));
        const [names, ...others] = rows;
        const isTable = names?.length > 1 && others.length > 1 && others.every(row => row.length === names.length);
        return isTable ? {
            names: names.slice(1), heading: clean($(table).find("caption").text()) || null, bases: [],
            rows: others.map(([label, ...cells]) => ({ label, values: cells.map(parseHtmlCell) }))
        } : null;
    });
    article.find("*").append(" ").prepend(" "); // Otherwise there's nothing between two paragraphs
    elements.forEach(table => $(table).replaceWith(tableMark));
    const texts = article.text().split(tableMark).map(clean);
    return tables.map((table, i) => table && { ...table, texts: [texts[i]] }).filter(table => table !== null);
}

function parseHtmlCell(text) {
    return cell.test(text) ? parseCell(text) : NaN;
}
