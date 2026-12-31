import fs from "node:fs";
import { canUseUrl, hasHandler } from "./compare.js";
import { throwErrors, validateSchema } from "./schemas.js";
import { normalizePollingFirmName } from "./utils.mjs";

const logosDirectory = new URL("../website/logos/", import.meta.url);
const configDirectory = new URL("../config/", import.meta.url);

export function getCountryIds() {
    return fs.readdirSync(configDirectory, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .sort();
}

/**
 * Loads the config of a country, and makes sure that it's valid
 */
export function loadConfig(countryId) {
    const load = name => {
        const data = JSON.parse(fs.readFileSync(new URL(`${countryId}/${name}.json`, configDirectory)));
        validateSchema(`config/${name}`, data, `config/${countryId}/${name}.json`);
        delete data.$schema;
        return data;
    };
    const config = {
        country: load("country"),
        elections: load("elections").elections,
        parties: load("parties").parties,
        pollsters: load("pollsters").pollsters,
        sources: load("sources").sources
    };
    if (config.country.id !== countryId) {
        throw new Error(`config/${countryId}/country.json has a different id: ${config.country.id}`);
    }
    throwErrors(`config/${countryId}`, getConfigErrors(config));
    return config;
}

/**
 * Checks everything that the schemas can't, which is mostly that the files agree with each other
 */
export function getConfigErrors({ country, elections, parties, pollsters, sources }) {
    const errors = [];
    const getIds = (name, items, prefix = "") => {
        const ids = new Set();
        for (const { id } of items) {
            if (ids.has(id)) {
                errors.push(`${name} ${id} is used more than once`);
            }
            if (!id.startsWith(prefix)) {
                errors.push(`${name} ${id} should start with ${prefix}`);
            }
            ids.add(id);
        }
        return ids;
    };
    const checkExists = (ids, id, name, user) => {
        if (!ids.has(id)) {
            errors.push(`${user} uses an unknown ${name}: ${id}`);
        }
    };
    const checkUnique = (values, name) => {
        const seen = new Set();
        for (const value of values) {
            if (seen.has(value)) {
                errors.push(`${name} ${value} is used more than once`);
            }
            seen.add(value);
        }
    };

    const prefix = country.id + "-";
    const associationIds = getIds("Association", country.associations);
    const regionIds = getIds("Region", country.regions, prefix);
    const groupIds = new Set(country.regions.filter(region => region.includes).map(region => region.id));
    for (const region of country.regions) {
        for (const id of region.includes ?? []) {
            checkExists(regionIds, id, "region", region.id);
            if (groupIds.has(id)) {
                errors.push(`${region.id} can't include ${id}, since that's also a group`);
            }
        }
    }
    regionIds.add(country.id);

    const partyIds = getIds("Party", parties, prefix);
    checkUnique(parties.map(party => party.abbreviations[0]), "Party abbreviation");
    for (const party of parties) {
        if (party.abbreviations.length > country.languages.length) {
            errors.push(`${party.id} has more abbreviations than the country has languages`);
        }
    }

    const pollsterIds = getIds("Pollster", pollsters);
    checkUnique(pollsters.flatMap(pollster =>
        [...new Set([pollster.name, ...(pollster.alternatives ?? [])].map(normalizePollingFirmName))]), "Pollster name");
    for (const pollster of pollsters) {
        if (pollster.logo && !fs.existsSync(new URL(pollster.logo, logosDirectory))) {
            errors.push(`${pollster.id} uses a logo that doesn't exist: ${pollster.logo}`);
        }
        pollster.associations.forEach(id => checkExists(associationIds, id, "association", pollster.id));
        (pollster.possibleBias ?? []).filter(bias => bias.party)
            .forEach(bias => checkExists(partyIds, bias.party, "party", pollster.id));
    }

    const electionIds = getIds("Election", elections, prefix);
    checkUnique(elections.map(election => election.v1Year).filter(year => year !== undefined), "v1Year");
    for (const election of elections) {
        checkExists(regionIds, election.region, "region", election.id);
        getIds(`${election.id} period`, election.periods);
        const dated = election.periods.filter(period => period.from || period.to)
            .map(period => ({ id: period.id, from: period.from ?? "0000-01-01", to: period.to ?? "9999-12-31" }))
            .sort((a, b) => a.from.localeCompare(b.from));
        dated.forEach((period, i) => {
            if (period.from > period.to) {
                errors.push(`${election.id} ${period.id} ends before it starts`);
            }
            if (i > 0 && period.from <= dated[i - 1].to) {
                errors.push(`${election.id} ${period.id} overlaps with ${dated[i - 1].id}`);
            }
        });
    }

    const allSources = Object.entries(sources).flatMap(([type, list]) =>
        list.map(source => ({ ...source, name: `${source.pollster ?? type} source for ${source.election}` })));
    checkUnique(allSources.map(source => source.name), "The"); // The saved polls would overwrite each other
    for (const source of allSources) {
        checkExists(electionIds, source.election, "election", source.name);
        if (source.pollster) {
            checkExists(pollsterIds, source.pollster, "pollster", source.name);
            if (!hasHandler(source.pollster)) {
                errors.push(`There's no parser for the ${source.name}`);
            } else if (source.url && !canUseUrl(source.pollster)) {
                errors.push(`The ${source.name} doesn't use a url`);
            }
        }
        const periods = elections.find(election => election.id === source.election)?.periods ?? [];
        const periodIds = new Set(periods.map(period => period.id));
        for (const table of source.tables ?? []) {
            const name = `${source.name}, ${table.section}`;
            if (table.period) {
                checkExists(periodIds, table.period, "period", name);
            } else if (periods.length > 1 && periods.some(period => !period.from && !period.to)) {
                errors.push(`${name} has no period, but some of the election's periods don't have dates`);
            }
            table.headings.filter(heading => heading.includes("-"))
                .forEach(id => checkExists(partyIds, id, "party", name));
        }
    }
    return errors;
}
