import fs from "node:fs";
import path from "node:path";

const userAgent = "PollsterAuditBot/1.0";

//region File Handling
function writeJsonToFile(directory, name, data, log = false) {
    writeToFile(directory, name + '.json', JSON.stringify(data), log);
}

function writeToFile(directory, fileName, contents, log = false) {
    if (log) {
        console.log(`Writing ${fileName}`);
    }
    fs.mkdirSync(path.dirname(directory + fileName), { recursive: true });
    fs.writeFileSync(directory + fileName, contents);
}

function getJsonFile(file, def = null) {
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : def;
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

function toIsoDate(time) {
    return new Date(time).toISOString().substring(0, 10);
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

const methods = {
    "telephone": /phone/i,
    "ivr": /ivr/i,
    "online": /online/i,
    "text": /text/i
};

// Gets every method that's mentioned, or null if there are none - E.x. IVR/telephone – rolling (1/3) -> telephone, ivr
function parseMethods(item) {
    const text = (item ?? "").replace(/phone \(IVR\)/i, "IVR"); // That's only IVR, not both
    const found = Object.keys(methods).filter(method => methods[method].test(text));
    return found.length > 0 ? found : null;
}

// Gets how much of a rolling poll is new, or null if it's not a rolling poll
// E.x. 1,000 (1/4) -> 1 of 4 | telephone (rolling) -> rolling, but doesn't say how much is new
function parseRolling(...items) {
    const text = items.filter(item => item != null).map(removeFootnotes).join(" ");
    const match = text.match(/\((\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)\)/);
    if (match && parseFloat(match[1]) > 0) {
        return { new: parseFloat(match[1]), of: parseFloat(match[2]) };
    }
    return match || /rolling/i.test(text) ? { new: null, of: null } : null;
}
//endregion

export { userAgent, writeJsonToFile, writeToFile, getJsonFile, removeFootnotes, parseCleanFloat, parseDate, toIsoDate,
    cleanPollingFirmName, normalizePollingFirmName, parseMethods, parseRolling };
