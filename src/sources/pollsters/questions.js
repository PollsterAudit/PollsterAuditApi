const maxDifference = 2; // Between the total, and the average of the groups. They're rounded
const maxTotal = 104;
const minTotal = 95;

const leaders = {
    "ca-lpc": "Carney|Trudeau", "ca-cpc": "Poilievre|Scheer", "ca-ndp": "Singh|Davies|Avi Lewis|Lewis", "ca-bq": "Blanchet",
    "ca-gpc": "Elizabeth May|May|Pedneault|Morrice", "ca-ppc": "Bernier"
};
const parties = {
    "ca-lpc": "Liberals?|LPC|LP|LIB|Lib", "ca-cpc": "Conservatives?|Conserv\\.|CPC|CP|CONS?|Cons?", "ca-ndp": "NDP|New Democrats?|New Democratic",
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
    "ca-atlantic": /^(?:ATL|Atl\.?|Atlantic(?: Canada)?)$/i, "ca-sk-mb": /^(?:SK ?\/ ?MB|MB ?\/ ?SK|Man\.? ?\/ ?SK|Sask\.? ?\/ ?Man(?:itoba|\.)?|Saskatchewan ?(?:\/|and|&) ?Manitoba|Manitoba ?(?:\/|and|&) ?Saskatchewan)$/i,
    "ca-prairies": /^(?:Prairies?|PRA)$/i, "ca-nb": /^(?:NB|New Brunswick)$/i, "ca-ns": /^(?:NS|Nova Scotia)$/i,
    "ca-pe": /^(?:PEI?|Prince Edward Island)$/i, "ca-nl": /^(?:NL|Newfoundland(?: (?:and|&) Labrador)?)$/i
};
// The first one that matches
const groupTypes = [
    ["all", /^(?:|total|all|canada(?: \(overall\))?|total canada|national|overall|all respondents|now|current|(?:current )?vote share)$/i],
    ["region", /^(?:Rest of Canada|ROC|Dublin|Rest of Leinster|Leinster|Munster|Conn(?:acht)?\/Ulster|BC ?\+? ?T(?:er|R))$/i],
    ["age", /^(?:(?:M|F|W|Men|Women) ?)?(?:<\d{2}|\d{2} ?(?:-|–|to) ?\d{2}|\d{2} ?\+|\d{2} (?:and over|up))(?: (?:M|F))?$|^(?:Gen\.? ?[XZ]|(?:Silent ?\/ ?)?Boomers?|Millennials?)$/i],
    ["gender", /^(?:M|F|W|Male|Female|Men|Women|Non-binary|Other\/Pref.*)$/i],
    ["income", /\$|^Don['’]t say$/],
    ["area", /^(?:Urban|Rural|Sub-?urban)$/i],
    ["education", /^(?:<=? ?HS|ES|HS|ES HS|HS or less|High ?school.*|Coll(?:ege)?|College ?\/.*|Uni(?:v(?:ersity)?)?\+?|Univ Grad|Post Sec|Trade.*)$/i],
    ["language", /^(?:English|French|Other language)$/i],
    ["class", /^(?:ABC1|C2DE|(?:Poor|Work(?:ing)?|Wkn?g|Mid(?:dle)?|Upr|Upper|Lower)(?: class)?)$/i],
    ["ethnicity", /^(?:White|Black|East Asian|Latino|Middle Eastern|South Asian|Southeast Asian|First Nations|Indigenous|Multiracial.*)$/i]
];
// Older polls, and how much it changed since then
const notGroup = /\b(?:19|20)\d\d\b|^(?:gap|change|chg|net|(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*\.?(?: \d+)?)$|last poll/i;
const months = /^May \d/;

function findParties(name) {
    const find = patterns => patterns.filter(([, pattern]) => pattern.test(name)).map(([id]) => id);
    return new Set([...find(partyPatterns), ...(months.test(name) ? [] : find(leaderPatterns))]);
}

/**
 * Gets the party that an answer is for, or that the person leads
 *
 * @param names every answer. Two countries can have a party with the same name, so this uses the one that has the others
 */
export function getParty(name, names = [name]) {
    const others = names.map(findParties).filter(found => found.size === 1).map(found => [...found][0].substring(0, 3));
    const found = findParties(name);
    const ids = found.size === 1 ? [...found] : [...found].filter(id => others.includes(id.substring(0, 3)));
    return ids.length === 1 ? ids[0] : null;
}

function getGroups(names, voteGroups) {
    const groups = names.map(name => {
        const region = Object.keys(regions).find(id => regions[id].test(name)) ?? null;
        const type = region ? "region" : groupTypes.find(([, pattern]) => pattern.test(name))?.[0] ?? (findParties(name).size > 0 ? "vote" : "other");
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
const isNet = (name, names) => /^(?:TOTAL |Total |\(?NET\b|Net:|(?:Top|Bottom|Low) ?2 ?Box)|\(Net\)$/i.test(name) ||
    (/^[A-Z][A-Z\d\s()'’/-]{4,}$/.test(name) && names.some(other => /[a-z]{3}/.test(other)));
const notAnswer = /^(?:sigma|mean|average|chi2?|margin of error|standard deviation|student['’]s t|base\b|total$|\(?unwtd|column)/i;

// The first rule that matches the question, its title, or its answers
const topics = [
    ["election-timing", /\b(?:when|early|another)\b.{0,40}\belection\b.{0,40}\?|call an? (?:early )?election/i],
    ["expected-winner", /(?:think|expect).{0,40}\b(?:win|form (?:the )?(?:next )?government)\b/i],
    ["vote-certainty", /how (?:certain|likely|committed|strong).{0,60}(?:vote|choice|support)/i],
    ["vote-second-choice", /second choice/i],
    ["vote-considered", /consider(?:ing)? voting/i],
    ["vote-past", /(?:did you vote|voted) (?:for )?.{0,30}(?:last|20\d\d|previous).{0,20}election/i],
    ["best-on-issue", /best (?:to|suited|able|party|leader|on|at).{0,60}(?:handle|deal|manage|issue|manag)|which (?:party|leader) .{0,40}(?:handle|issue)/i],
    ["preferred-pm", /(?:best|preferred|make the best|preference[s]? for) (?:choice (?:for|as) )?prime minister/i],
    ["vote", /(?:vote|voting) (?:for|intention)|first preference vote|election (?:was|were) held.{0,140}\b(?:vote|support)|would you (?:be most likely to )?vote|which party would you/i],
    ["government", /(?:satisfied|approve|satisfaction|approval|performance|job).{0,60}\bgovernment\b|\bgovernment\b.{0,40}(?:satisfied|satisfaction|approval|performance)/i],
    ["approval", /approv(?:e|al)/i],
    ["favourability", /favou?rabl|impression|\bview of\b/i],
    ["direction", /right (?:direction|track)|wrong (?:direction|track)/i],
    ["issues", /most important.{0,40}issue|(?:top|important) (?:\w+ )?issues?|issues? (?:facing|of concern)/i]
];

// Otherwise it's the question of another table
const scales = {
    direction: /right|wrong/i, approval: /approv|satisf|perform|good|yes/i, government: /approv|satisf|perform|good|yes/i,
    favourability: /favou?r|positive|good|like/i, "vote-certainty": /certain|commit|likely|strong|change|sure|yes/i,
    "vote-considered": /consider|open|yes/i, issues: /cost|inflation|health|economy|housing/i
};
const partyTopics = ["vote", "vote-past", "vote-second-choice", "preferred-pm", "best-on-issue", "expected-winner"];
const hasParties = answers => answers.filter(({ party }) => party).length >= 3;

// If the answers can be from that question
function isAnswered(text, answers) {
    const topic = topics.find(([, pattern]) => pattern.test(text))?.[0];
    return partyTopics.includes(topic) ? hasParties(answers) :
        !hasParties(answers) && (!scales[topic] || scales[topic].test(answers.map(({ name }) => name).join(" | ")));
}

function getTopic(text, answers) {
    const names = answers.map(({ name }) => name).join(" | ");
    const isParties = hasParties(answers);
    const isLeaders = isParties && new RegExp(`^(?:${leaderNames})$`).test(answers.find(({ party }) => party).name);
    const topic = topics.find(([, pattern]) => pattern.test(text))?.[0];
    const isParty = topic === "vote-considered" || partyTopics.includes(topic);
    if (isParties && !isParty) {
        return isLeaders ? "preferred-pm" : text ? "other" : "vote";
    }
    if (isParty && ["vote", "vote-past", "preferred-pm"].includes(topic) && !isParties) {
        return "other"; // Something about the vote, but not who it's for
    }
    if (topic && (!scales[topic] || scales[topic].test(names))) {
        return topic;
    }
    return /favou?rable/i.test(names) ? "favourability" : /approve/i.test(names) ? "approval" :
        (!text || /issue|important|concern/i.test(text)) && !topic && /cost of living|inflation|jobs|economy/i.test(names) && /health ?care|immigration|housing/i.test(names) ? "issues" : "other";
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
    text = text.replace(/\s+/g, " ");
    // Some have a number, and what it's about - E.x. Q3. [Avi Lewis] Do you have...?
    const numbered = [...text.matchAll(/(?<![\p{L}\d])Q[\w+.]{0,14}\. ?(?:\[[^\]]*\] ?)?(?<text>\p{Lu}[^?·]{8,420}\?)/gu)].map(({ groups }) => groups.text);
    const questions = numbered.length > 0 ? numbered : [...text.matchAll(/(?<![\p{L}])(?:(?:Q\w{0,5}|SD\d+)[.:]? (?:Q: )?)?(?<text>(?:If|Do|Does|Did(?! not)|Are|Is|Was|Were|Which|Who|What|Whom|How|Since|When|Where|Will|Would|Should|Can|Could|Have|Has|Thinking|Regardless|Overall(?=,)|In general|In your opinion|Generally|Based|To what|To the best|Please|On|For|And|Now)\b[^?]{8,420}\?)/gu)]
        .map(({ groups }) => groups.text);
    return (isLast ? questions.at(-1) : questions[0]) ?? text.match(/\b(?:Please (?:rate|indicate|tell)|How strong)\b[^?]{20,420}?[.:](?= |$)/)?.[0] ?? null;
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
    if (new Set(names).size !== names.length || groups.filter(({ type, name }) => type === "other" && !name.includes(": ")).length > groups.length / 2) {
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
        // Others leave out a party for the regions that it isn't in
        const isPartial = group => topic === "issues" || (group !== all && group.values.includes(null) && getTotal(group) >= 85);
        const wrong = groups.filter(group => !((isPartial(group) || getTotal(group) >= minTotal) && getTotal(group) <= maxTotal));
        // Small groups can have an answer that isn't shown
        if ((all && wrong.includes(all)) || wrong.length > groups.length * 0.15) {
            return `adds up to ${getTotal(wrong[0]).toFixed(1)} for ${wrong[0].name}`;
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
 * Checks if we don't know what a question is about, or what an answer is called
 */
function getUnclearPart({ subject, text, answers }) {
    if (/^Base ?=|^\(?weighted sample|^all respondents$|rather not say/i.test(subject ?? "")) {
        return "only has who was asked";
    }
    if (/\bQ[A-Z0-9][\w.]*\. /.test(text ?? "")) {
        return "has the text of another question"; // Its code is in the middle, and the table could be for either one
    }
    // Two lines that were read as one - E.x. to the next election Fairly committed | Conservative Party of Canada Liberal Party of
    if (answers.some(({ name }) => /^\p{Ll}.* (?:\p{Lu}\p{Ll}|Net:)|Party of$/u.test(name))) {
        return "answers with a part of another one";
    }
    return !subject && /(?<!which of )the following (?:individuals|people|statements?\b)|each of the following|^would (?:that|this|it) be|^(?:do you agree or disagree|how about you)\?$/i.test(text ?? "") ?
        "doesn't say who or what it's about" : null;
}

const groupRows = ["all", "region", "gender", "age", "area", "education", "income"];
const dates = /^(?:Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)[a-z]*\.? \d/;

/**
 * Some tables on webpages have the groups in the rows, or a separate question in each row. This turns them into tables with
 * an answer in each row. The ones with older polls are left out
 *
 * @return a list of tables. The heading is what the question in that row is about
 */
export function splitTable({ names, rows, ...table }) {
    const used = names.map((name, i) => i).filter(i => !/^(?:net|change|leading party)$/i.test(names[i]) && rows.every(({ values }) => !Number.isNaN(values[i])));
    names = used.map(i => names[i]);
    rows = rows.map(({ label, values }) => ({ label, values: used.map(i => values[i]) }));
    if (names.length === 0 || rows.some(({ label }) => dates.test(label))) {
        return [];
    }
    const countGroups = names => getGroups(names, "vote").filter(({ type }) => groupRows.includes(type)).length;
    const labels = rows.map(({ label }) => label);
    // It can start with everyone, followed by voters of each party and other groups that we don't know
    const isTotalFirst = /\boverall\b/i.test(labels[0]) || getGroups(labels.slice(0, 1), "vote")[0]?.type === "all" && labels.slice(1).some(label => countGroups([label]) > 0 || getParty(label));
    const isGroups = (isTotalFirst || countGroups(labels) > rows.length / 2) && countGroups(names) <= names.length / 2;
    if (isGroups) {
        return [{ ...table, names: labels, rows: names.map((label, i) => ({ label, values: rows.map(({ values }) => values[i]) })) }];
    }
    const isTotal = values => values.length > 1 && Math.abs(values.reduce((total, value) => total + value, 0) - 100) <= maxTotal - 100;
    if (rows.every(({ values }) => isTotal(values)) && countGroups(names) === 0) {
        return rows.map(({ label, values }) => ({ ...table, heading: label, names: ["Total"], rows: names.map((label, i) => ({ label, values: [values[i]] })) }));
    }
    return [{ ...table, names, rows }];
}

/**
 * Turns a table into questions. Usually it only has one, but some have everyone next to the people who decided
 *
 * @param text the question, if the report has it
 * @param isNearby if the question is only close to the table, so it could be from another one
 * @param title the heading above it
 */
export function createQuestions({ names, rows, ...table }, options) {
    const isDecided = names.map(name => /\bdecided\b/i.test(name));
    const isAll = names.map((name, i) => !isDecided[i] && groupTypes[0][1].test(name));
    if (!isDecided.includes(true) || !isAll.includes(true)) {
        return [createQuestion({ ...table, names, rows }, options)];
    }
    const select = (isUsed, rename) => {
        const pick = values => values.filter((_, i) => isUsed[i]);
        const used = rows.map(({ label, values }) => ({ label, values: pick(values) })).filter(({ values }) => values.some(value => value !== null));
        const bases = (table.bases ?? []).map(({ label, values }) => ({ label, values: values.length === names.length ? pick(values) : [] }));
        return createQuestion({ ...table, names: pick(names).map(rename), rows: used, bases }, options);
    };
    return [select(isAll, name => name), select(isAll.map(value => !value), name => /\bdecided\b/i.test(name) ? "Total" : name)];
}

function createQuestion({ names, rows, bases = [], heading = null }, { text = null, isNearby = false, title = null, voteGroups = "vote", topic, subject, rename = name => name } = {}) {
    names = names.map(rename);
    rows = rows.filter(({ label }) => !notAnswer.test(label));
    const labels = rows.map(({ label }) => label);
    const answers = labels.map(label => ({ name: label, party: getParty(label, labels), net: isNet(label, labels) }));
    if (isNearby && text && !isAnswered(text, answers)) {
        text = null;
    }
    const samples = [bases.find(({ label }) => /unweighted|unwtd|^total:/i.test(label)), bases.find(({ label }) => /(?<!un)weighted|\(wtd/i.test(label))];
    samples[0] ??= bases.find(base => base !== samples[1]);
    const getSample = (base, column) => base?.values[column] > 0 && base.values.length === names.length ? Math.round(base.values[column]) : null;
    const used = names.map((name, column) => ({ name, column })).filter(({ name }) => !notGroup.test(name) && !/^\d\d-\d\d-/.test(name));
    const allGroups = getGroups(used.map(({ name }) => name), voteGroups).map(({ type, name, region }, i) => {
        const { column } = used[i];
        return {
            type, name, region, sample: getSample(samples[0], column), weighted: getSample(samples[1], column),
            values: rows.map(({ values }) => values[column])
        };
    }).filter(({ values, sample }) => sample !== null ? values.some(value => value !== null) : values.some(value => value > 0));
    // The same group can be there twice, such as for two sets of incomes
    const getName = ({ type, name }) => type === "all" ? type : `${type} ${name}`;
    const isSame = (a, b) => getName(a) === getName(b) && a.sample === b.sample && JSON.stringify(a.values) === JSON.stringify(b.values);
    const groups = allGroups.filter((group, i) => !allGroups.slice(0, i).some(other => isSame(other, group)));
    // If they have different values, then we can't tell which one is right
    const isClear = group => groups.filter(other => getName(other) === getName(group)).length === 1;
    const subjects = /\b(?:each of )?the following (?:individuals|people|statements|potential|areas|issues)|each of the following/i;
    if (!subject && title && subjects.test(text ?? "")) {
        subject = title;
    }
    // It can also be a part of the question, or only say who was asked
    if (heading && (/^(?:Q\w+|FEDVT\d?|\(?n ?=.*|Base:.*|Results .*)$/.test(heading) || (text && (text.endsWith(heading) || heading.endsWith(text))))) {
        heading = null;
    }
    const description = [text, title, heading].filter(value => value).join(" ");
    topic ??= getTopic(description, answers);
    if (topic === "vote" && answers.some(({ name }) => /undecided|don['’]t know|not sure|unsure|not eligible|not vote|spoil|\bUND\b/i.test(name))) {
        topic = "vote-all";
    }
    subject ??= getSubject(heading ?? "") ?? getSubject(text ?? "") ?? getSubject(title ?? "") ?? (topic.startsWith("vote") ? null : heading);
    if (topic === "government" || /^[A-Z]{7,}$/.test(subject ?? "")) {
        subject = null; // Some only have a code - E.x. GOVTRUST
    }
    const all = groups.find(({ type }) => type === "all") ?? groups[0];
    const total = all?.values.reduce((total, value, i) => answers[i].net ? total : total + (value ?? 0), 0);
    const multiple = total > maxTotal || /select all|choose (?:up to|all)|up to (?:two|three|five)|top (?:two|three)|which of the following .{0,80}(?:fan of|do you|have you)/i.test(text ?? "");
    const clear = groups.filter(isClear);
    return { topic, subject, text, unit: "percent", multiple, answers, groups: clear.length >= groups.length * 0.75 ? clear : groups };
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
    // One of them doesn't have the total, and they don't have a group in common
    const isOther = (a, b) => [a, b].some(({ groups }) => !groups.some(({ type }) => type === "all")) &&
        !a.groups.some(group => b.groups.some(({ type, name }) => type === group.type && name === group.name));
    const describe = ({ topic, subject, text }) => `${topic}${subject ? ` (${subject})` : ""}: ${(text ?? "").substring(0, 60)}`;
    const getTotal = ({ groups }) => JSON.stringify(groups.find(({ type }) => type === "all")?.values);
    // Some have the name of a group after the subject - E.x. President of the United States SK MB
    const getSubjectOnly = question => questions.filter(other => other.subject && question.subject?.startsWith(`${other.subject} `) &&
        other.text === question.text && getTotal(other) && getTotal(other) === getTotal(question))[0]?.subject ?? question.subject;
    for (const original of questions) {
        const question = { ...original, subject: getSubjectOnly(original) };
        const problem = getProblem(question) ?? getVoteProblem(question, parties) ?? getUnclearPart(question) ??
            (!question.text && question.multiple ? "adds up to too much" : null) ??
            (!question.text && !question.groups.some(({ type }) => type === "all") ? "no question or total" : null) ??
            (!question.topic.startsWith("vote") && !["issues", "preferred-pm"].includes(question.topic) && !question.text && (!question.subject || question.topic === "other") ? "no question" : null);
        if (problem) {
            problems.push(`${describe(question)} ${problem}`);
            continue;
        }
        const same = checked.find(other => other.topic === question.topic && other.subject === question.subject && (other.text === question.text || !question.text || !other.text) &&
            JSON.stringify(other.answers) === JSON.stringify(question.answers) && (getTotal(other) === getTotal(question) || isOther(other, question)));
        if (same) {
            const isNew = group => !same.groups.some(({ type, name }) => type === group.type && name === group.name);
            same.groups.push(...question.groups.filter(isNew));
        } else {
            checked.push(question);
        }
    }
    // A summary of the other tables, with a single answer for each person or issue - E.x. Top2box
    const isSummary = ({ subject, text, multiple }) => /^(?:top|bottom) ?\d ?box$/i.test(subject ?? "") ||
        (subject && multiple && checked.some(other => other.text === text && !other.multiple && other.answers.some(({ name }) => name.toLowerCase().endsWith(subject.toLowerCase()))));
    checked.splice(0, checked.length, ...checked.filter(question => !isSummary(question)));
    // One without its text could be the same question again
    const isKnown = ({ topic, subject, text }) => !text && checked.some(other => other.text && other.topic === topic && other.subject === subject);
    checked.splice(0, checked.length, ...checked.filter(question => !isKnown(question)));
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
