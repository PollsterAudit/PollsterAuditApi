const maxDifference = 2; // Between the total, and the average of the groups. They're rounded
const maxTotal = 104;
const minTotal = 95;

const leaders = {
    "ca-lpc": "Carney|Trudeau", "ca-cpc": "Poilievre|Scheer", "ca-ndp": "Singh|Davies|Avi Lewis|Lewis", "ca-bq": "Blanchet",
    "ca-gpc": "Elizabeth May|May|Pedneault|Morrice", "ca-ppc": "Bernier"
};
const parties = {
    "ca-lpc": "Liberals?|LPC|LP|LIB", "ca-cpc": "Conservatives?|Conserv\\.|CPC|CP|CON", "ca-ndp": "NDP|New Democrats?|New Democratic",
    "ca-bq": "Bloc|BQ", "ca-gpc": "Greens?|GPC|GP|GRN", "ca-ppc": "People['’]?s|PPC|PP",
    "ie-ff": "Fianna F[aá]il", "ie-fg": "Fine Gael", "ie-sf": "Sinn F[eé]in", "ie-sd": "Social Democrats?", "ie-lab": "Labour",
    "ie-gp": "Green Party", "ie-pbps": "PBP|People Before Profit", "ie-aon": "Aont[uú]", "ie-ii": "Independent Ireland"
};
const toPatterns = names => Object.entries(names).map(([id, pattern]) => [id, new RegExp(`(?<![\\p{L}])(?:${pattern})(?![\\p{L}])`, "u")]);
const partyPatterns = toPatterns(parties);
const leaderPatterns = toPatterns(leaders);
const leaderNames = "Mark Carney|Pierre Poilievre|Avi Lewis|Don Davies|Jagmeet Singh|Yves-François Blanchet|Elizabeth May|Mike Morrice|" +
    "Jonathan Pedneault|Maxime Bernier|Justin Trudeau|Donald Trump|Micheál Martin|Simon Harris|Mary Lou McDonald|Holly Cairns";

const regions = {
    "ca-bc": /^(?:BC|B\.C\.|British Columbia)$/i, "ca-ab": /^(?:AB|Alberta)$/i, "ca-sk": /^(?:SK|Sask\.?|Saskatchewan)$/i,
    "ca-mb": /^(?:MB|Manitoba)$/i, "ca-on": /^(?:ON|Ont\.?|Ontario)$/i, "ca-qc": /^(?:QC|PQ|Que\.?|Qu[eé]bec)$/i,
    "ca-atlantic": /^(?:ATL|Atl\.?|Atlantic(?: Canada)?)$/i, "ca-sk-mb": /^(?:SK ?\/ ?MB|MB ?\/ ?SK|Sask ?\/ ?Man|Saskatchewan ?(?:\/|and|&) ?Manitoba|Manitoba ?(?:\/|and|&) ?Saskatchewan)$/i,
    "ca-prairies": /^(?:Prairies?|PRA)$/i, "ca-nb": /^(?:NB|New Brunswick)$/i, "ca-ns": /^(?:NS|Nova Scotia)$/i,
    "ca-pe": /^(?:PEI?|Prince Edward Island)$/i, "ca-nl": /^(?:NL|Newfoundland(?: (?:and|&) Labrador)?)$/i
};
// The first one that matches
const groupTypes = [
    ["all", /^(?:|total|all|canada|total canada|national|overall|all respondents|now|current)$/i],
    ["region", /^(?:Rest of Canada|ROC|Dublin|Rest of Leinster|Leinster|Munster|Conn(?:acht)?\/Ulster|BC ?\+ ?Ter)$/i],
    ["age", /^(?:(?:M|F|Men|Women) )?(?:<\d{2}|\d{2} ?(?:-|–|to) ?\d{2}|\d{2} ?\+|\d{2} and over)(?: (?:M|F))?$|^(?:Gen\.? ?[XZ]|(?:Silent ?\/ ?)?Boomers?|Millennials?)$/i],
    ["gender", /^(?:M|F|Male|Female|Men|Women|Non-binary|Other\/Pref.*)$/i],
    ["income", /\$|^Don['’]t say$/],
    ["area", /^(?:Urban|Rural|Sub-?urban)$/i],
    ["education", /^(?:<=? ?HS|HS|HS or less|High ?school.*|Coll(?:ege)?|College\/.*|Univ(?:ersity)?\+?|Univ Grad|Post Sec|Trade.*)$/i],
    ["language", /^(?:English|French|Other language)$/i],
    ["class", /^(?:ABC1|C2DE|Poor|Working|Middle|Upper)$/i],
    ["ethnicity", /^(?:White|Black|East Asian|Latino|Middle Eastern|South Asian|Southeast Asian|First Nations|Indigenous|Multiracial.*)$/i]
];
// Older polls, and how much it changed since then
const notGroup = /\b(?:19|20)\d\d\b|^(?:gap|change|chg|net|(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*\.?(?: \d+)?)$|last poll/i;
const months = /^May \d/;

/**
 * Gets the party that an answer is for, or that the person leads
 */
export function getParty(name) {
    const find = patterns => patterns.filter(([, pattern]) => pattern.test(name)).map(([id]) => id);
    const found = new Set([...find(partyPatterns), ...(months.test(name) ? [] : find(leaderPatterns))]);
    return found.size === 1 ? [...found][0] : null;
}

function getGroups(names, voteGroups) {
    const groups = names.map(name => {
        const region = Object.keys(regions).find(id => regions[id].test(name)) ?? null;
        const type = region ? "region" : groupTypes.find(([, pattern]) => pattern.test(name))?.[0] ?? (getParty(name) ? "vote" : "other");
        return { type, name: name || "Total", region };
    });
    // Prairies doesn't have Alberta in it if that's another column
    if (groups.some(({ region }) => region === "ca-ab")) {
        groups.filter(({ region }) => region === "ca-prairies").forEach(group => group.region = "ca-sk-mb");
    }
    groups.forEach((group, i) => {
        const end = groups.findIndex(({ type }, j) => j >= i && type !== "vote");
        if (group.type === "vote") {
            // How they voted in the last election, if it has the people who didn't
            const isPast = end !== -1 && /did not vote|didn['’]t vote/i.test(groups[end].name);
            group.type = isPast ? "past-vote" : voteGroups;
        } else if (/^(?:did not|didn['’]t) vote$/i.test(group.name)) {
            group.type = "past-vote";
        } else if (/^undecided$/i.test(group.name)) {
            group.type = "vote";
        }
    });
    return groups;
}

// E.x. TOTAL SATISFIED | (NET) Any | CONCERNED
const isNet = (name, names) => /^(?:TOTAL |Total |\(?NET\b|Net:)/.test(name) ||
    (/^[A-Z\s]{5,}$/.test(name) && names.some(other => /[a-z]{3}/.test(other)));
const notAnswer = /^(?:sigma|mean|average|chi2?|margin of error|base\b|total$|\(?unwtd|column)/i;

// The first rule that matches the question, its title, or its answers
const topics = [
    ["election-timing", /\b(?:when|early|next)\b.{0,40}\belection\b.{0,40}\?|call an? (?:early )?election/i],
    ["expected-winner", /(?:think|expect).{0,40}\b(?:win|form (?:the )?(?:next )?government)\b/i],
    ["vote-certainty", /how (?:certain|likely|committed|strong).{0,60}(?:vote|choice|support)/i],
    ["vote-second-choice", /second choice/i],
    ["vote-considered", /consider(?:ing)? voting/i],
    ["vote-past", /(?:did you vote|voted) (?:for )?.{0,30}(?:last|20\d\d|previous).{0,20}election/i],
    ["best-on-issue", /best (?:to|suited|able|party|leader|on|at).{0,60}(?:handle|deal|manage|issue|manag)|which (?:party|leader) .{0,40}(?:handle|issue)/i],
    ["preferred-pm", /(?:best|preferred|make the best|preference[s]? for) (?:choice (?:for|as) )?prime minister/i],
    ["vote", /(?:vote|voting) (?:for|intention)|first preference vote|would you (?:be most likely to )?vote|which party would you/i],
    ["government", /(?:satisfied|approve|satisfaction|approval|performance|job).{0,60}\bgovernment\b|\bgovernment\b.{0,40}(?:satisfied|satisfaction|approval|performance)/i],
    ["approval", /approv(?:e|al)/i],
    ["favourability", /favou?rabl|impression|\bview of\b/i],
    ["direction", /right (?:direction|track)|wrong (?:direction|track)/i],
    ["issues", /most important.{0,40}issue|(?:top|important) (?:\w+ )?issues?|issues? (?:facing|of concern)/i]
];

function getTopic(text, answers) {
    const names = answers.map(({ name }) => name).join(" | ");
    const isParties = answers.filter(({ party }) => party).length >= 3;
    const isLeaders = isParties && new RegExp(`^(?:${leaderNames})$`).test(answers.find(({ party }) => party).name);
    const topic = topics.find(([, pattern]) => pattern.test(text))?.[0];
    const isParty = ["vote", "vote-second-choice", "vote-considered", "vote-past", "preferred-pm", "best-on-issue", "expected-winner"].includes(topic);
    if (isParties && !isParty) {
        return isLeaders ? "preferred-pm" : text ? "other" : "vote";
    }
    if (isParty && ["vote", "vote-past", "preferred-pm"].includes(topic) && !isParties) {
        return "other"; // Something about the vote, but not who it's for
    }
    if (topic) {
        return topic;
    }
    return /favou?rable/i.test(names) ? "favourability" : /approve/i.test(names) ? "approval" :
        /cost of living|inflation|jobs|economy/i.test(names) && /health ?care|immigration|housing/i.test(names) ? "issues" : "other";
}

const getSubject = text => {
    const names = new Set(text.replace(/\b(?:Prime Minister|PM) Carney/g, "Mark Carney").match(new RegExp(leaderNames, "g")) ?? []);
    return names.size === 1 ? [...names][0] : null;
};

/**
 * Finds a question in the text around a table
 *
 * @param isLast if the last question should be used, instead of the first one
 */
export function findQuestion(text, isLast = false) {
    const questions = [...text.replace(/\s+/g, " ").matchAll(/(?<![\p{L}])(?:(?:Q\w{0,5}|SD\d+)[.:]? (?:Q: )?)?(?<text>(?:If|Do|Does|Did|Are|Is|Was|Were|Which|Who|What|Whom|How|When|Where|Will|Would|Should|Can|Could|Have|Has|Thinking|Regardless|Overall|In general|Generally|Based|To what|On|For|And|Now)\b[^?]{8,420}\?)/gu)]
        .map(({ groups }) => groups.text);
    return (isLast ? questions.at(-1) : questions[0]) ?? null;
}

/**
 * Checks if the numbers of a question make sense. A column that was read as another one is worse than not having the question
 *
 * @return what's wrong with it, or null if nothing is
 */
export function getProblem({ topic, answers, groups, multiple, unit }) {
    if (answers.length < 2 || groups.length === 0) {
        return "not enough answers";
    }
    const names = groups.map(({ type, name }) => `${type} ${name}`);
    if (new Set(names).size !== names.length || groups.filter(({ type }) => type === "other").length > groups.length / 2) {
        return "groups that aren't clear";
    }
    if (answers.some(({ name }) => /\d ?%/.test(name))) {
        return "answers with numbers in them";
    }
    if (new Set(answers.map(({ name }) => name)).size !== answers.length || answers.some(({ name }) => !name)) {
        return "answers without their own name";
    }
    if (groups.some(({ values }) => values.length !== answers.length || values.some(value => value !== null && !(value >= 0 && value <= 100)))) {
        return "missing values";
    }
    const all = groups.find(({ type }) => type === "all");
    if (unit === "percent" && !multiple) {
        const getTotal = ({ values }) => values.reduce((total, value, i) => answers[i].net ? total : total + (value ?? 0), 0);
        // Some only show the most important issues
        const wrong = groups.filter(group => !((topic === "issues" || getTotal(group) >= minTotal) && getTotal(group) <= maxTotal));
        // Small groups can have an answer that isn't shown
        if ((all && wrong.includes(all)) || wrong.length > groups.length * 0.15) {
            return `adds up to ${getTotal(wrong[0]).toFixed(1)}`;
        }
    }
    // Every person is in one region, one age, and so on. So the average of those is the same as the total
    if (all?.weighted) {
        const others = groups.filter(group => group !== all);
        for (let i = 0; i < others.length; i++) {
            let size = 0;
            for (let j = i; j < others.length && others[j].type === others[i].type && others[j].weighted !== null; j++) {
                size += others[j].weighted;
                if (size > all.weighted * 1.02) {
                    break;
                }
                if (j > i && Math.abs(size - all.weighted) <= Math.max(all.weighted * 0.012, 3)) {
                    const part = others.slice(i, j + 1);
                    const wrong = answers.some((_, k) => all.values[k] !== null && part.every(({ values }) => values[k] !== null) &&
                        Math.abs(part.reduce((total, { values, weighted }) => total + values[k] * weighted, 0) / size - all.values[k]) > maxDifference);
                    if (wrong) {
                        return `the groups from ${part[0].name} to ${part.at(-1).name} don't match the total`;
                    }
                    break;
                }
            }
        }
    }
    return null;
}

/**
 * Turns a table into a question, or null if it's something else
 *
 * @param text the question, if the report has it
 * @param title the heading above it
 */
export function createQuestion({ names, rows, bases = [], heading = null }, { text = null, title = null, voteGroups = "vote", topic, subject } = {}) {
    rows = rows.filter(({ label }) => !notAnswer.test(label));
    const answers = rows.map(({ label }) => ({ name: label, party: getParty(label), net: isNet(label, rows.map(({ label }) => label)) }));
    const samples = [bases.find(({ label }) => /unweighted|unwtd|^total:/i.test(label)), bases.find(({ label }) => /(?<!un)weighted|\(wtd/i.test(label))];
    samples[0] ??= bases.find(base => base !== samples[1]);
    const getSample = (base, column) => base?.values[column] > 0 && base.values.length === names.length ? Math.round(base.values[column]) : null;
    const used = names.map((name, column) => ({ name, column })).filter(({ name }) => !notGroup.test(name) || /^\d{2} ?[-–]/.test(name));
    const hasDecided = names.some(name => /\bdecided\b/i.test(name));
    const groups = getGroups(used.map(({ name }) => name), voteGroups).map(({ type, name, region }, i) => {
        const { column } = used[i];
        return {
            type, name, region, sample: getSample(samples[0], column), weighted: getSample(samples[1], column),
            values: rows.map(({ values }) => values[column])
        };
    }).filter(({ type }) => !hasDecided || type !== "all").map(group => // It has both, and only one of them adds up to 100
        /\bdecided\b/i.test(group.name) ? { ...group, type: "all" } : group
    ).filter(({ values, sample }) => sample !== null ? values.some(value => value !== null) : values.some(value => value > 0));
    // A dash is the same as 0, unless the group didn't get this question
    groups.forEach(group => group.values = group.values.map(value => value === null && group.sample !== null ? 0 : value));
    const description = [text, title, heading].filter(value => value).join(" ");
    topic ??= getTopic(description, answers);
    if (topic === "vote" && answers.some(({ name }) => /undecided|don['’]t know|not sure|unsure/i.test(name))) {
        topic = "vote-all";
    }
    subject ??= getSubject(heading ?? "") ?? getSubject(text ?? "") ?? getSubject(title ?? "") ?? (topic.startsWith("vote") ? null : heading);
    if (topic === "government") {
        subject = null;
    }
    const all = groups.find(({ type }) => type === "all") ?? groups[0];
    const total = all?.values.reduce((total, value, i) => answers[i].net ? total : total + (value ?? 0), 0);
    const multiple = total > maxTotal || /select all|choose (?:up to|all)|up to (?:two|three|five)|top (?:two|three)|which of the following .{0,80}(?:fan of|do you|have you)/i.test(text ?? "");
    return { topic, subject, text, unit: "percent", multiple, answers, groups };
}

/**
 * Removes the questions that have something wrong with them, or that we can't tell what they're about. <br>
 * Tables that were split up have the same question and total, so they're put back together
 *
 * @param parties the results that we already know, from another part of the report
 * @return the questions, and a list of what was wrong with the others
 */
export function checkQuestions(questions, parties = {}) {
    const checked = [];
    const problems = [];
    const describe = ({ topic, subject, text }) => `${topic}${subject ? ` (${subject})` : ""}: ${(text ?? "").substring(0, 60)}`;
    for (const question of questions) {
        const problem = getProblem(question) ?? getVoteProblem(question, parties) ??
            (!question.text && question.multiple ? "adds up to too much" : null) ??
            (!question.topic.startsWith("vote") && !["issues", "preferred-pm"].includes(question.topic) && !question.text && !question.subject ? "no question" : null);
        if (problem) {
            problems.push(`${describe(question)} ${problem}`);
            continue;
        }
        const getTotal = ({ groups }) => JSON.stringify(groups.find(({ type }) => type === "all")?.values);
        const same = checked.find(other => other.topic === question.topic && other.subject === question.subject && (other.text === question.text || !question.text || !other.text) &&
            JSON.stringify(other.answers) === JSON.stringify(question.answers) && getTotal(other) === getTotal(question));
        if (same) {
            const isNew = group => !same.groups.some(({ type, name }) => type === group.type && name === group.name);
            same.groups.push(...question.groups.filter(isNew));
        } else {
            checked.push(question);
        }
    }
    // Two questions with the same description could be about anything
    const getKey = ({ topic, subject, text }) => JSON.stringify([topic, subject, text]);
    return {
        questions: checked.filter(question => {
            const isUnique = checked.filter(other => getKey(other) === getKey(question)).length === 1;
            if (!isUnique) {
                problems.push(`${describe(question)} isn't the only one`);
            }
            return isUnique;
        }),
        problems
    };
}

// The vote has to be the same as the one that we already checked
function getVoteProblem({ topic, answers, groups }, parties) {
    const all = groups.find(({ type }) => type === "all");
    if (topic !== "vote" || !all) {
        return null;
    }
    const wrong = answers.find(({ party }, i) => party in parties && all.values[i] !== null && Math.abs(all.values[i] - parties[party]) > 1);
    return wrong ? `has another result for ${wrong.party}` : null;
}

/**
 * Gets the results of each region from the question about the vote. Only for regions that are in country.json
 */
export function getRegionResults(questions) {
    const vote = questions.find(({ topic }) => topic === "vote");
    return (vote?.groups ?? []).filter(({ region }) => region !== null).map(({ region, sample, values }) => ({
        region, sample, marginOfError: null,
        parties: Object.fromEntries(vote.answers.flatMap(({ party }, i) => party && values[i] !== null ? [[party, values[i]]] : [])),
        others: null
    })).filter(({ parties }) => Object.keys(parties).length > 1);
}
