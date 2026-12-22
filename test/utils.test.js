import test from "node:test";
import assert from "node:assert/strict";
import {
    cleanPollingFirmName, normalizePollingFirmName, parseCleanFloat, parseDate, parseMethods, parseRolling
} from "../src/utils.mjs";

test("parseCleanFloat gets the number at the start of a cell", () => {
    const cells = {
        "39.9": 39.9,
        "40.85": 40.85,
        "±3.1 pp": 3.1,
        "± 3.1": 3.1,
        "± 2.6%": 2.6,
        "±2.0 pp (c=95%)": 2,
        "1,000 (1/4)": 1000,
        "17,559,353": 17559353,
        "1,049[2]": 1049,
        "5[a]": 5,
        "": null,
        "—N/a": null,
        "N/A": null,
        "–": null,
        "payment required": null
    };
    for (const cell in cells) {
        assert.equal(parseCleanFloat(cell), cells[cell], cell);
    }
    assert.equal(parseCleanFloat(null), null);
});

test("parseDate always uses UTC", () => {
    const dates = {
        "December 20, 2026": "2026-12-20",
        "10 January 2006": "2006-01-10",
        "August 1984": "1984-08-01",
        "2008-09-08": "2008-09-08",
        "April 2, 1993[note 1]": "1993-04-02",
        "October 14, 1972[1]": "1972-10-14"
    };
    for (const date in dates) {
        assert.equal(parseDate(date), Date.parse(dates[date] + "T00:00:00Z"), date);
    }
    for (const invalid of [null, "", "Voting results"]) {
        assert.equal(parseDate(invalid), null);
    }
});

test("polling firm names are cleaned", () => {
    assert.equal(cleanPollingFirmName("Ekos[3]"), "Ekos");
    assert.equal(cleanPollingFirmName("Asking Canadians[note 1]"), "Asking Canadians");
    assert.equal(cleanPollingFirmName("YouGov (MRP)"), "YouGov");
    assert.equal(cleanPollingFirmName("GPC P.A."), "GPC P.A.");
    assert.equal(normalizePollingFirmName("Léger"), "leger");
});

test("polling methods are found, however they're written", () => {
    const cells = {
        "Telephone (rolling)": ["telephone"],
        "Phone (IVR)": ["ivr"],
        "IVR/telephone – rolling (1/3)": ["telephone", "ivr"],
        "text/online": ["online", "text"],
        "Online": ["online"],
        "—N/a": null,
        "": null
    };
    for (const cell in cells) {
        assert.deepEqual(parseMethods(cell), cells[cell], cell);
    }
    assert.equal(parseMethods(null), null);
});

test("rolling polls say how much of them is new", () => {
    assert.deepEqual(parseRolling("telephone (rolling)", "1,000 (1/4)"), { new: 1, of: 4 });
    assert.deepEqual(parseRolling("online", "1,305 (0.3/1)"), { new: 0.3, of: 1 });
    assert.deepEqual(parseRolling("telephone (rolling)", "1,000"), { new: null, of: null });
    assert.equal(parseRolling("telephone", "1,000[2]"), null);
    assert.equal(parseRolling(null, undefined), null);
});
