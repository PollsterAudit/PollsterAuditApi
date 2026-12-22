import test from "node:test";
import assert from "node:assert/strict";
import { getConfigErrors, getCountryIds, loadConfig } from "../src/config.js";

test("the config of every country is valid", () => {
    assert.deepEqual(getCountryIds(), ["ca", "ie"]);
    getCountryIds().forEach(loadConfig);
});

// Applies the change to a copy of the config, and makes sure that it's found
function assertError(change, expected) {
    const config = loadConfig("ca");
    change(config);
    const errors = getConfigErrors(config);
    assert.ok(errors.some(error => expected.test(error)), `${change}\n${errors.join("\n") || "No errors"}`);
}

test("mistakes that the schemas can't find", () => {
    assertError(({ parties }) => parties[1].id = parties[0].id, /Party ca-lpc is used more than once/);
    assertError(({ parties }) => parties[1].abbreviations[0] = "LPC", /abbreviation LPC is used more than once/);
    assertError(({ parties }) => parties[0].id = "us-dem", /Party us-dem should start with ca-/);
    assertError(({ parties }) => parties.shift(), /unknown party: ca-lpc/);
    assertError(({ country }) => country.regions.at(-1).includes.push("ca-atlantic"), /also a group/);
    assertError(({ country }) => country.regions.shift(), /ca-atlantic uses an unknown region: ca-nl/);
    assertError(({ country }) => country.associations.pop(), /unknown association: cric/);
    assertError(({ pollsters }) => pollsters[0].alternatives = ["LÉGER"], /name leger is used more than once/);
    assertError(({ elections }) => elections[1].v1Year = 2026, /v1Year 2026 is used more than once/);
    assertError(({ elections }) => elections[0].region = "ca-xx", /unknown region: ca-xx/);
    assertError(({ elections }) => elections.pop(), /unknown election: ca-federal-20/);
    assertError(({ elections }) => elections.at(-1).periods[1].to = "1945-04-17", /overlaps with/);
    assertError(({ elections }) => elections.at(-1).periods[1].from = "1946-01-01", /ends before it starts/);
    assertError(({ sources }) => sources.wikipedia[0].tables[0].period = "campaign_period", /unknown period/);
    assertError(({ elections, sources }) => {
        delete sources.wikipedia[0].tables[0].period; // Only needed with multiple periods
        elections[0].periods.push({ id: "campaign_period", name: "Campaign period" });
    }, /don't have dates/);
    assertError(({ sources }) => sources.wikipedia[1].election = "ca-federal-46", /used more than once/);
    assertError(({ sources }) => sources.pollsters.find(({ pollster }) => pollster === "abacus-data").url = "https://example.com/", /doesn't use a url/);
});
