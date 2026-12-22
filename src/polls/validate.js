import { getSchemaErrors } from "../schemas.js";
import { getIdPrefix } from "./polls.js";

const maxInvalidPolls = 5;

/**
 * Finds everything that's wrong with a question
 */
export function getQuestionErrors(question, config) {
    const errors = getSchemaErrors("data/poll#/definitions/question", question);
    if (errors.length > 0) {
        return errors;
    }
    for (const { party } of question.answers) {
        if (party !== null && !config.parties.some(({ id }) => id === party)) {
            errors.push(`uses an unknown party: ${party}`);
        }
    }
    for (const { name, region, values } of question.groups) {
        if (region !== null && !config.country.regions.some(({ id }) => id === region)) {
            errors.push(`uses an unknown region: ${region}`);
        }
        if (values.length !== question.answers.length) {
            errors.push(`doesn't have a value for each answer: ${name}`);
        }
    }
    return errors;
}

/**
 * Finds everything that's wrong with a poll
 */
export function getPollErrors(poll, config) {
    const errors = getSchemaErrors("data/poll", poll);
    if (errors.length > 0) {
        return errors; // The checks below need a poll that has everything
    }
    const { start, end } = poll.dates;
    if (start !== null && start > end) {
        errors.push("starts after it ends");
    }
    if (poll.rolling?.new > poll.rolling?.of) {
        errors.push("has more new answers than answers");
    }
    if (!poll.id.startsWith(getIdPrefix(poll))) {
        errors.push("has an id for another poll");
    }
    const election = config.elections.find(election => election.id === poll.election);
    if (!election?.periods.some(period => period.id === poll.period)) {
        errors.push(`uses an unknown election or period: ${poll.election} ${poll.period}`);
    }
    if (poll.pollster !== null && !config.pollsters.some(pollster => pollster.id === poll.pollster)) {
        errors.push(`uses an unknown pollster: ${poll.pollster}`);
    }
    const regions = new Set();
    for (const { region, parties } of poll.results) {
        if (regions.has(region)) {
            errors.push(`has multiple results for ${region}`);
        }
        regions.add(region);
        if (region !== config.country.id && !config.country.regions.some(({ id }) => id === region)) {
            errors.push(`uses an unknown region: ${region}`);
        }
        for (const id in parties) {
            if (!config.parties.some(party => party.id === id)) {
                errors.push(`uses an unknown party: ${id}`);
            }
        }
    }
    for (const question of poll.questions ?? []) {
        errors.push(...getQuestionErrors(question, config));
    }
    return errors;
}

/**
 * Splits the polls into the ones that we can publish, and the ones that have something wrong with them. <br>
 * A typo shouldn't hold back every other poll, but fails if there's too many since that means the parser is broken.
 */
export function validatePolls(polls, config) {
    const valid = [];
    const invalid = [];
    const ids = new Set();
    for (const poll of polls) {
        const errors = getPollErrors(poll, config);
        if (ids.has(poll.id)) {
            errors.push("has the same id as another poll");
        }
        ids.add(poll.id);
        if (errors.length === 0) {
            valid.push(poll);
        } else {
            invalid.push({ poll, errors });
        }
    }
    if (valid.length === 0 || invalid.length > maxInvalidPolls) {
        throw new Error(`${invalid.length} of ${polls.length} polls are invalid` +
            (invalid.length > 0 ? `, the first is ${invalid[0].poll.id}: ${invalid[0].errors.join(", ")}` : ""));
    }
    return { valid, invalid };
}
