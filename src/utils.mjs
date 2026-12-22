import fs from "node:fs";

//region File Handling
function loadJson(path) {
    return JSON.parse(fs.readFileSync(new URL(path, import.meta.url)));
}

function writeJsonToFile(directory, name, data, log = false) {
    writeToFile(directory, name + '.json', JSON.stringify(data), log);
}

function writeToFile(directory, fileName, contents, log = false) {
    if (log) {
        console.log(`Writing ${fileName}`);
    }
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(directory + fileName, contents);
}

function getJsonFile(path, def = null) {
    return fs.existsSync(path) ? JSON.parse(fs.readFileSync(path)) : def;
}
//endregion

//region Structure creations
function createCitation(url, date, sourceExt = null) {
    const citation = {
        "url": url,
        "date": date
    };
    if (sourceExt) {
        citation["sourceExt"] = sourceExt;
    }
    return citation;
}
//endregion

//region Cleaning
// Removes footnotes - E.x. 1,049[2] -> 1,049 | April 2, 1993[note 1] -> April 2, 1993
function removeFootnotes(item) {
    return item.replace(/\[[^\]]*]/g, '').trim();
}

// Gets the number at the start of a cell, or null if there isn't one
// E.x. ± 3.1 -> 3.1 | ±2.0 pp (c=95%) -> 2 | 1,200 (1/3) -> 1200 | N/A -> null
function parseCleanFloat(item) {
    if (item == null) {
        return null;
    }
    const match = removeFootnotes(item).match(/^±?\s*(\d[\d,]*\.?\d*)/);
    return match ? parseFloat(match[1].replaceAll(',', '')) : null;
}

// Gets the timestamp of a date, or null if it's not a valid date
// Always uses UTC, otherwise the data would depend on the timezone of whoever is running this
function parseDate(item) {
    if (item == null) {
        return null;
    }
    const time = Date.parse(removeFootnotes(item) + " UTC");
    return isNaN(time) ? null : time;
}

function cleanPollingFirmName(item) {
    if (item == null) {
        return null;
    }
    // Removes citations & Brackets - E.x. Ekos[3] -> Ekos | YouGov (MRP) -> YouGov
    return removeFootnotes(item).replace(/\s*\([^)]*\)/g, '').trim();
}

function normalizePollingFirmName(name) {
    return name.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
}
//endregion

export { loadJson, writeJsonToFile, writeToFile, getJsonFile, createCitation,
    parseCleanFloat, parseDate, cleanPollingFirmName, normalizePollingFirmName };
