import * as cheerio from "cheerio";
import { extractText, getDocumentProxy } from "unpdf";
import { parseDate, toIsoDate } from "../../utils.mjs";

export const readerVersion = 1; // Increase this to read every report again

// How reports and newspapers write the name of each party, in English and French. "Conservatives" are two parties that never
// existed at the same time, so a poll only has one of them
const partyNames = {
    "ca-lpc": "Liberals?(?: Party)?(?: of Canada)?|LPC|LP|LIB|Grits|[Pp]arti libéral(?: du Canada)?|[Ll]ibéra(?:ux|le)s?|PLC",
    "ca-cpc": "Conser(?:- )?vativ ?es?(?: Party)?(?: of Canada)?|CPC|CP|CONS?|Tor(?:ies|y)|[Pp]arti conservateur(?: du Canada)?|[Cc]onservateurs?|PCC",
    "ca-ndp": "New Democratic Party(?: of Canada)?(?: ?[(\\[]NDP[)\\]])?|New Democrats?|NDP|Nouveau Parti démocratique|[Nn]éo-démocrates?|NPD",
    "ca-bq": "(?:Le )?(?:Bloc|BLOC)(?: [Qq]u[eé]b[eé]cois)?|BQ|[Bb]loquistes",
    "ca-gpc": "Greens?(?: Party)?(?: of Canada)?|GREEN|GPC|GRN|GP|[Pp]arti [Vv]ert(?: du Canada)?|(?<=[Ll]es )[Vv]erts|PVC",
    "ca-ppc": "People['’]?s? Party(?: of Canada)?(?: \\(PPC\\))?|PPC|[Pp]arti populaire(?: du Canada)?",
    "ca-pc": "(?:The )?Progressive[- ]Conservatives?(?: Party)?(?: \\(PC\\))?|PCs?|Tor(?:ies|y)|Conservatives?(?: Party)?|[Pp]arti (?:progressiste-)?conservateur|(?:[Pp]rogressistes-)?[Cc]onservateurs",
    "ca-ca": "(?:Canadian |CA/)?(?:Reform[ /-])?Alliance(?: Party)?(?: \\(CA\\))?|CRCA|CA|[Aa]llian(?:ce canadienne|cistes)",
    "ca-reform": "Reform(?:ers| Party)?|[Pp]arti réformiste|[Rr]éformistes|REF",
    "ca-sc": "Social Credit(?: Party)?|Socreds?|[Cc]réditistes?|[Cc]rédit [Ss]ocial",
    "ie-ff": "Fianna F[aá]il|FF|(?:Miche[aá]l )?Martin['’]s party",
    "ie-fg": "Fine Gael|FG|(?:(?:Leo )?Varadkar|(?:Simon )?Harris|(?:Enda )?Kenny)['’]s party",
    "ie-sf": "Sinn F[eé]in|SF|(?:Mary Lou )?McDonald['’]s party|(?:Gerry )?Adams['’]s? party",
    "ie-sd": "(?:The )?Social Democrats|Soc Dems?|SDs?",
    "ie-lab": "Labour(?: Party)?|LAB",
    "ie-gp": "Green(?: Party|s)?|GP",
    "ie-pbps": "(?:Solidarity ?[-–/]? ?)?(?:People [Bb]efore [Pp]rofit|PBP)(?: ?[-–/]? ?Solidarity)?(?: ?[-–/(] ?(?:PBP|S-PBP)\\)?)?|S-PBP",
    "ie-aon": "Aont[uú]",
    "ie-ii": "Independent Ireland",
    "ie-ri": "Renua(?: Ireland)?",
    "ie-ia": "Independent Alliance"
};
// The parties that every national poll has
const mainParties = { ca: ["ca-lpc", "ca-cpc", "ca-pc"], ie: ["ie-ff", "ie-fg"] };
const minTotal = 86; // Others can be left out
const maxTotal = 102;

const months = {
    jan: 1, feb: 2, "fév": 2, fev: 2, mar: 3, apr: 4, avr: 4, may: 5, mai: 5, jun: 6, juin: 6, jul: 7, juil: 7, aug: 8, "aoû": 8, aou: 8,
    sep: 9, oct: 10, nov: 11, dec: 12, "déc": 12
};
const month = "(?:Jan(?:uary|vier)?|Feb(?:ruary)?|[Ff][ée]v(?:rier)?|Mar(?:ch|s)?|Apr(?:il)?|[Aa]vr(?:il)?|May|[Mm]ai|June?|[Jj]uin|July?|[Jj]uil(?:let)?|" +
    "Aug(?:ust)?|[Aa]o[ûu]t|Sept?(?:ember|embre)?|[Oo]ct(?:ober|obre)?|[Nn]ov(?:ember|embre)?|Dec(?:ember)?|[Dd][ée]c(?:embre)?|" +
    "janvier|mars|septembre)\\.?(?![a-zé])";
const weekday = "(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,? |(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) )?";
const day = "\\d{1,2}(?:st|nd|rd|th|er)?(?![\\d%])";
const year = "(?:19|20)\\d\\d(?!\\d)";
const to = ",? ?(?:to|and|through|until|au|et|[-–—]) ?(?:the |le )?";
const ranges = [
    // December 26, 2025 to January 3, 2026 | May 17-30 | Thursday, August 28th to Monday, September 1st, 2025
    `(?<m1>${month}) (?:the )?${day}(?:,? ${year})?${to}${weekday}(?:(?<m2>${month}) (?:the )?)?(?<d1>${day})(?:,? (?<y1>${year}))?`,
    `${day}(?: ${month})?(?:,? ${year})?${to}${weekday}(?<d2>${day}) (?<m3>${month})(?:,? (?<y2>${year}))?` // 28 June and 12 July 2023
].join("|");
// Only with one of these before it, since it's usually when the poll was published
const fieldwork = "(?:conducted|carried out|undertaken|completed|taken|interviewed|surveyed|polled|fieldwork|field(?:ed)?|in the field|" +
    "interviews|survey dates?|r[ée]alis[ée]e?s?|men[ée]e?s?|effectu[ée]e?s?|collecte|ending|interrog[ée]e?s?)";

function toTime(monthName, dayText, yearText) {
    const key = monthName.toLowerCase().replace(".", "");
    const number = months[key.slice(0, 4)] ?? months[key.slice(0, 3)];
    return parseDate(`${yearText}-${String(number).padStart(2, "0")}-${String(parseInt(dayText)).padStart(2, "0")}`);
}

/**
 * Finds when a report was published. Only used to know the year of the poll
 */
function getPublished(text, url) {
    const [, urlYear, urlMonth] = url.match(/[/_.-]((?:19|20)\d\d)[/_.-]?(0[1-9]|1[0-2])(?!\d{3})/) ?? [];
    if (urlYear) {
        return Date.UTC(urlYear, urlMonth, 0);
    }
    const match = text.match(new RegExp(`(?<m>${month}) (?<d>${day}),? (?<y>${year})|(?<d2>${day}) (?<m2>${month}),? (?<y2>${year})`))?.groups;
    return match ? toTime(match.m ?? match.m2, match.d ?? match.d2, match.y ?? match.y2) : null;
}

/**
 * Finds the last day of the fieldwork. If the report doesn't have the year next to it, then it's based on when it was published
 */
export function findEnd(text, url = "") {
    const published = getPublished(text, url);
    const range = new RegExp(ranges, "g");
    const start = new RegExp(`${fieldwork}[^.!?]{0,140}`, "gi");
    const read = (monthName, dayText, yearText) => {
        if (yearText) {
            return toTime(monthName, dayText, yearText);
        }
        if (published === null) {
            return null;
        }
        const publishedYear = new Date(published).getUTCFullYear();
        const time = toTime(monthName, dayText, publishedYear);
        return time === null || time <= published + 32 * 86400000 ? time : toTime(monthName, dayText, publishedYear - 1);
    };
    const getEnd = ({ groups: { m1, m2, m3, d1, d2, y1, y2 } }) => read(m3 ?? m2 ?? m1, d1 ?? d2, y1 ?? y2);
    for (const { 0: part, index } of text.matchAll(start)) {
        const after = text.substring(index, index + part.length + 40);
        const match = after.matchAll(range).next().value;
        if (match) {
            const time = getEnd(match);
            return time === null ? null : toIsoDate(time);
        }
        const single = after.match(new RegExp(`(?:\\bon|ending|\\ble|ended|:) ${weekday}(?:(?<m>${month}) (?<d>${day})|(?<d2>${day}) (?<m2>${month}))(?:,? (?<y>${year}))?`))?.groups;
        if (single) {
            const time = read(single.m ?? single.m2, single.d ?? single.d2, single.y);
            return time === null ? null : toIsoDate(time);
        }
    }
    return null;
}

const people = "(?:(?:randomly[- ]selected|eligible|likely|registered|decided|adult|Canadian|Irish|French|English|online|nationally|representative|" +
    "a|general|population|of|voting[- ]age|telephone|live|unique|completed)[ ,-]+){0,4}" +
    "(?:Canadians|adults|voters|respondents|people|residents|interviews|electors|Quebecers|Quebeckers|Ontarians|Albertans|Manitobans|Britons|citizens|" +
    "Americans|men|Atlantic Canadians|British Columbians|British Columbia|Quebec|Ontario|members|participants|r[ée]pondants?|personnes|[ée]lecteurs|Canadiens|" +
    "Qu[ée]b[ée]cois|adultes|individuals|cases|constituents|decided)";
const count = "(?<![\\d,.$€])(?<n>\\d{1,2}[, \u00a0]\\d{3}|\\d{3,5})(?![\\d%]|,\\d|\\.\\d)";
const samplePatterns = [
    `\\b[Nn] ?= ?${count}`,
    `(?:sample(?: size)?|survey|poll|panel|sampling|[ée]chantillon|sondage|interviewed|surveyed|polled|spoke (?:to|with)|among|aupr[èe]s)` +
        `(?: (?:size|was|is|of|a|an|the|with|by|among|online|national|randomized|representative|telephone|total|approximately|about|over|just|` +
        `nationally|random|probability|de|d['’]|des|web|repr[ée]sentatif|conducted|n|telephone|consisted|randomly|recruited|included|total(?:ing)?|dual|frame|IVR|stratified)){0,8}:? ${count}`,
    `${count} ${people}`
].map(pattern => new RegExp(pattern, "g"));

/**
 * Finds the sample size. The first one is usually for everyone, and the other ones are for a part of it
 */
export function findSample(text) {
    for (const pattern of samplePatterns) {
        for (const { 0: match, index, groups: { n } } of text.matchAll(pattern)) {
            const value = Number(n.replace(/\D/g, ""));
            const before = text.substring(index - 20, index) + match.substring(0, match.indexOf(n));
            if (value >= 200 && !/\b(?:almost|nearly|over|more than|around|about|approximately|roughly|some|environ|plus de|près de) $|(?<!un)weighted /i.test(before) && !(/^(?:19|20)\d\d$/.test(n) && value < 2030)) {
                return value;
            }
        }
    }
    return null;
}

export function findMargin(text) {
    const start = /margins? (?:of|for) (?:sampling )?error|marge d['’]erreur|accurate (?:to )?(?:within )?|sample of (?:the|this) (?:same )?size|considered accurate|sampling error/gi;
    for (const { index } of text.matchAll(start)) {
        const match = text.substring(index, index + 170).match(/(?:±|\+ ?\/ ?[-–—]|\+ ?ou ?[-–]|\+[-–]|plus[- ]or[- ]minus|plus ou moins|within|(?:is|of|was|est de|de|at) (?=[\d.,]+ ?(?:%|per|point)))[ ]?(\d{0,2}(?:[.,]\d+)?)(?!\d)/i);
        const value = match?.[1] ? Number(match[1].replace(",", ".")) : NaN;
        if (value > 0.5 && value < 12) {
            return value;
        }
    }
    return null;
}

function getTotal(results) {
    return Object.values(results).reduce((a, b) => a + b, 0);
}

// Numbers next to one of these aren't for a party either
const others = "[Ii]ndependents?(?!\\w| Ireland| Alliance)(?: ?(?:/|and|&) ?(?:[Oo]thers?|other parties|non-party)(?: candidates?)?)?|[Oo]thers\\b|(?:[Aa]n|[Ss]ome)?other part(?:y|ies)|" +
    "Renua|Socialist Party|Workers['’] Party";
const undecided = "[Uu]ndecideds?|UD|[Dd]on['’]?t know|DK|[Uu]nsure|[Nn]ot sure|[Uu]ncertain";

// Wikipedia has the Reform Party and the Canadian Alliance in the same column for some elections
function getNames(id, ids) {
    return id === "ca-ca" && !ids.includes("ca-reform") ? `${partyNames[id]}|${partyNames["ca-reform"]}` : partyNames[id];
}

function createPatterns(ids) {
    return new RegExp(`(?<other>\\b(?:${others}))|(?<undecided>\\b(?:${undecided})\\b)|(?<same>\\b(?:[Tt]he|[Tt]heir) party(?:['’]s support)?(?!['’a-z])|(?<=[.] )It(?= (?:is|has|remains|now|was)))|` + ids.map((id, i) =>
        `(?<!(?:%|[Pp]er ?cent) (?:of|des) )(?<p${i}>\\b(?:${getNames(id, ids)}))(?![a-zé])(?!['’]?s? (?:voter|supporter|[Ll]eader|government|partisan|MP|candidate|minister|seat|base))`)
        .join("|") +
        "|(?<!margin of error of (?:about |approximately |\\+ ?\\/ ?- ?|± ?|plus or minus )?|[\\d.,+−$€–-]|\\b(?:up|down|from|than|gained|lost|dropped|fell|rose|jumped|increased|decreased|(?<!followed )by|de|du) )" +
        "(?<number>\\d{1,2}(?:[.,]\\d{1,2})?)(?![\\d]|,\\d{3}|\\.\\d)(?<unit>-? ?%|[- ]?per[- ]?cent(?!age)| ?p\\.? ?100| pour cent)?", "g");
}

function getTokens(text, ids) {
    let last = null;
    let tokens = [...text.matchAll(createPatterns(ids))].map(({ 0: match, index, groups }) => groups.number ?
        { value: Number(groups.number.replace(",", ".")), isPercent: Boolean(groups.unit), index, end: index + match.length } :
        { id: groups.undecided ? "undecided" : groups.other ? "other" : groups.same ? "same" : ids.find((id, i) => groups[`p${i}`]), index, end: index + match.length });
    tokens = tokens.filter(({ value, end }) => value === undefined || !onlyRegion.test(text.substring(end, end + 70)));
    // Sinn Féin remains the most popular party. The party is up two points to 31%
    return tokens.map(token => {
        last = token.id && !["same", "undecided"].includes(token.id) ? token.id : last;
        return token.id === "same" ? { ...token, id: last ?? "other" } : token;
    });
}

const regions = "Quebec|Québec|Ontario|Alberta|British Columbia|BC|B\\.C|Atlantic|Prairies|Manitoba|Saskatchewan|West(?:ern)?|Newfoundland|Nova Scotia|" +
    "New Brunswick|GTA|905|416|Toronto|Montreal|Montréal|Vancouver|Calgary|Edmonton|Dublin|Munster|Leinster|Connacht|Ulster|Belle Province";
const groups = new RegExp(`\\b(?:${regions}|province|[Mm]en|[Ww]omen|[Mm]ales?|[Ff]emales?|young|older|aged|ages|francophones|homeowners|unionized|` +
    "(?:the|a) region|[Aa]mong (?:those|the)(?! surveyed| polled| asked| general| public| population| electorate)|certain to vote|graduates|university|income|urban|rural|boomers?|millennials?|Gen Z|soft|definitely)\\b");
// Something else than who people would vote for
const otherQuestion = /\b(?:approv|disapprov|favou?rab|unfavou?rab|(?:second|2nd|other) (?:choice|preference)|would (?:also )?consider|consider voting|best (?:Prime|prime)|preferred|satisf|trust|seats\b|core (?:vote|support)|before undecided|past|voted for|previous|last (?:election|month|week|poll|time|year)|general election result|20\d\d election|results? (?:from|of) 20|identif|Party ID|leader)/i;
const pastResult = /\b(?:which|who) won [\d.]+|\bin the (?:last )?election\b/i;
const comparison = /\b(?:past|previous|last (?:election|month|week|poll|time|year))\b/gi; // Those can be in the same sentence as the result
const mainQuestion = /\b(?:nationally|national(?:e|ement)?|vot(?:e|ing) inten|intentions? de vote|decided|leaning|leaners|committed|horse ?race|popular vote|(?:election|vote) (?:were|was|is|took|to be) (?:to be )?(?:held|happen|place|today|tomorrow)|excluded|excluding|across the country|state of the parties|vote for|party support|[ée]lections? avaient? lieu|r[ée]partition)/i;
const trend = new RegExp(`(?:(?:${month}|${year}|Wave \\d)[^A-Za-z]{0,12}){4}|Movement|change from`);

// A result of one region, in a sentence about the whole country - E.x. the BQ at 27% in Quebec
const onlyRegion = /^[^.;,(]{0,45}\b(?:in|within|au|across) (?:the )?(?:province|Quebec|Québec|Qu[eé]bec|Ontario|Alberta|B\.?C|Atlantic|Prairies|West)|^ ?(?:\((?:in )?|in )(?:Quebec|QC|Québec)(?: only)?\b/;

// Otherwise it's for everyone else
function isParty(token) {
    return token?.id?.includes("-") ?? false;
}

let lastSentences = { text: null };

/**
 * Splits text in sentences, and finds which ones are about a region, a group, or another question. A table is one long sentence
 */
function getSentences(text) {
    if (lastSentences.text !== text) {
        let position = 0;
        const sentences = text.split(/(?<=(?<!\b(?:vs|Mr|Ms|Mrs|Dr|St|No|B\.C|U\.S))[.?!;•¤][”"’)]?) ?(?=[^a-z\d.])/).map(sentence => {
            const start = text.indexOf(sentence, position);
            position = start + sentence.length;
            const isOther = sentence.length < 600 && (groups.test(sentence) || pastResult.test(sentence) || otherQuestion.test(sentence.replace(comparison, ""))) && !mainQuestion.test(sentence);
            return { sentence, start, end: position, isOther };
        });
        lastSentences = { text, sentences };
    }
    return lastSentences.sentences;
}

/**
 * Finds the numbers that are next to a party, for as long as every party is only there once
 *
 * @param isBefore if the number is before the name - E.x. 33.6% CPC, 27.1% LPC
 * @param column which number after the name to use, for tables that have everyone before the decided voters
 */
function readPairs(text, tokens, isBefore, needsPercent, column = 0) {
    const pairs = [];
    const sentences = getSentences(text);
    let current = 0;
    for (let i = 0; i < tokens.length; i++) {
        const { id } = tokens[i];
        while (sentences[current].end <= tokens[i].index && current < sentences.length - 1) {
            current++;
        }
        let next = i + 1;
        while (!isBefore && needsPercent && tokens[next]?.value !== undefined && !tokens[next].isPercent) {
            next++; // How many people there were is sometimes before it
        }
        const number = id && tokens[isBefore ? i - 1 : next];
        if (number?.value === undefined || (needsPercent && !number.isPercent)) {
            continue;
        }
        const between = isBefore ? text.substring(number.end, tokens[i].index) : text.substring(tokens[i].end, number.index);
        if (between.length <= (isBefore ? 40 : 75) && !(isBefore ? /[.!?;:•¤]|\d/ : next > i + 1 ? /[^\d\s,()-][^\d]*\d+[^\d\s,()-]|[!?;•¤]/ : /[!?;•¤]|\. [A-Z]|\.\s*$|\d/).test(between)) {
            const used = column === 0 ? number : tokens[next + column];
            const isInRow = column === 0 || tokens.slice(next, next + 1 + column).every(({ id, index }, j, row) => !id && (j === 0 || index - row[j - 1].end < 4));
            if (used && isInRow) {
                pairs.push({ isOther: sentences[current].isOther, id, value: used.value, index: tokens[i].index, end: Math.max(tokens[i].end, used.end) });
            }
        }
    }
    return pairs;
}

/**
 * Finds the result of each party in every sentence. The number can be before or after the name, but it's usually the same for
 * the whole sentence
 */
function readSentences(text, tokens) {
    const pairs = [];
    let first = 0;
    for (const { sentence, start, end, isOther } of getSentences(text)) {
        while (first < tokens.length && tokens[first].index < start) {
            first++;
        }
        const inside = [];
        const hasPercent = /\d ?(?:%|per ?cent)/.test(sentence);
        for (let i = first; i < tokens.length && tokens[i].index < end; i++) {
            const token = tokens[i];
            const previous = inside.at(-1);
            if (token.id ? previous?.id !== token.id : token.isPercent || (hasPercent && !Number.isInteger(token.value))) {
                inside.push(token);
            }
        }
        const ids = inside.filter(({ id }) => id);
        const numbers = inside.filter(({ id }) => !id);
        const add = (party, number) => pairs.push({ isOther, id: party.id, value: number.value, index: party.index, end: Math.max(party.end, number.end) });
        if (ids.length > 0 && numbers.length > 0 && numbers.length <= 12) {
            const isShared = /\b(?:both|each|tied|all at|dead even)\b/.test(sentence);
            let parties = [];
            let number = null;
            for (let i = 0; i < inside.length; i++) {
                const token = inside[i];
                if (token.id) {
                    if (number) {
                        add(token, number); // 44% would vote Liberal, compared with 36% for the Conservatives
                        number = null;
                    } else if (!parties.some(({ id }) => id === token.id)) {
                        parties.push(token);
                    }
                } else if (parties.length > 1) {
                    const values = inside.slice(i, i + parties.length);
                    if (values.length === parties.length && values.every(({ id }) => !id)) {
                        parties.forEach((party, k) => add(party, values[k])); // Liberals lead the Conservatives, 42% to 38%
                        i += values.length - 1;
                    } else if (isShared) {
                        parties.forEach(party => add(party, token));
                    }
                    parties = [];
                } else if (parties.length === 1) {
                    add(parties.pop(), token);
                } else {
                    number = token;
                }
            }
        }
    }
    return pairs;
}

/**
 * Puts pairs together for as long as they don't contradict each other, and are from the same kind of sentence
 */
function* getRuns(pairs, maxDistance) {
    for (let start = 0; start < pairs.length; start++) {
        if (!isParty(pairs[start])) {
            continue;
        }
        const results = {};
        const rest = {}; // The number for other parties, and undecided voters
        let last = pairs[start];
        for (let i = start; i < pairs.length; i++) {
            const pair = pairs[i];
            if (pair.index - last.end > maxDistance || (pair.id in results && results[pair.id] !== pair.value) || pair.isOther !== last.isOther) {
                break;
            }
            (isParty(pair) ? results : rest)[pair.id] ??= pair.value;
            last = pair;
        }
        yield { results, ...rest, index: pairs[start].index, end: last.end, isOther: pairs[start].isOther };
    }
}

/**
 * Finds tables with the parties at the top, and charts that have all of the numbers before or after the names <br>
 * E.x. LPC CPC NDP GPC BQ Other Canada 46% 25% 17% 7% 5% 1%
 */
function* readRows(text, tokens) {
    for (let start = 0; start < tokens.length; start++) {
        if (!isParty(tokens[start]) || isParty(tokens[start - 1])) {
            continue;
        }
        const names = [];
        for (let i = start; isParty(tokens[i]) && (names.length === 0 || tokens[i].index - names.at(-1).end < 45); i++) {
            names.push(tokens[i]);
        }
        if (names.length < 3 || new Set(names.map(({ id }) => id)).size !== names.length) {
            continue;
        }
        let hasUndecided = false; // Then it's before the table with only the decided voters
        const getValues = isAfter => {
            const values = [];
            let first = isAfter ? start + names.length : start - 1;
            while (["other", "undecided"].includes(tokens[first]?.id)) {
                hasUndecided ||= tokens[first].id === "undecided";
                first += isAfter ? 1 : -1;
            }
            for (let i = first; values.length < names.length + 2; i += isAfter ? 1 : -1) {
                const token = tokens[i];
                const edge = values.at(isAfter ? -1 : 0) ?? (isAfter ? names.at(-1) : names[0]);
                const distance = token && (isAfter ? token.index - edge.end : edge.index - token.end);
                if (!token || token.id || distance > (values.length === 0 ? 130 : 6)) {
                    break;
                }
                isAfter ? values.push(token) : values.unshift(token);
            }
            return values;
        };
        const after = getValues(true);
        const isAbove = after.length >= names.length; // Otherwise the numbers before it are from another table
        for (const values of isAbove ? [after] : [getValues(false)]) {
            // There can be one for the other parties
            const isOtherFirst = /\b(?:other|another)\b/i.test(text.substring(names[0].index - 40, names[0].index)) ? 1 : 0;
            for (const size of [names.length, names.length + 1, names.length + 2]) {
                for (const offset of new Set([0, values.length - size])) {
                    const used = offset < 0 ? [] : values.slice(offset, offset + size);
                    const total = used.reduce((sum, { value }) => sum + value, 0);
                    if (used.length === size && total >= 97 && total <= maxTotal) {
                        const first = size > names.length ? isOtherFirst : 0;
                        yield {
                            results: Object.fromEntries(names.map(({ id }, i) => [id, used[i + first].value])), isWhole: true, undecided: hasUndecided ? 100 : 0,
                            index: Math.min(names[0].index, used[0].index), end: Math.max(names.at(-1).end, used.at(-1).end)
                        };
                    }
                }
            }
        }
    }
}

/**
 * Finds the results of every column in the tables that have a party on each row, and of every row in the ones that have the
 * parties at the top. Those are for the regions, groups, and older polls. It's not known which one is which
 */
function* readGroups(text, tokens) {
    const cell = "(?:\\d{1,3}(?:[.,]\\d{1,2})? ?%?|[-–—*](?!\\d))";
    const start = new RegExp(`^[^\\d%]{0,60}? (${cell}(?: ${cell})+)(?![\\d.,%])`);
    let table = [];
    const getColumns = function* () {
        const size = Math.min(...table.map(({ values }) => values.length));
        for (let i = 0; i < (table.length > 2 ? size : 0); i++) {
            for (const isLast of [false, true]) { // Some rows have something else in front of them
                yield Object.fromEntries(table.map(({ id, values }) => [id, values.at(isLast ? i - size : i)]).filter(([, value]) => value !== null));
            }
        }
    };
    const parties = tokens.filter(isParty);
    for (const [i, { id, end }] of parties.entries()) {
        const row = text.substring(end, Math.min(end + 400, parties[i + 1]?.index ?? Infinity)).match(start);
        if (!row) {
            continue;
        }
        const cells = row[1].match(new RegExp(cell, "g"));
        const used = cells.some(cell => cell.includes("%")) ? cells.filter(cell => !/^\d+ ?$/.test(cell)) : cells;
        const values = used.map(cell => /\d/.test(cell) ? parseFloat(cell.replace(",", ".")) : null);
        if (table.some(row => row.id === id) || (table.length > 0 && end - table.at(-1).end > 500)) {
            yield* getColumns();
            table = [];
        }
        table.push({ id, values, end });
    }
    yield* getColumns();

    for (let i = 0; i < tokens.length; i++) {
        const names = [];
        while (isParty(tokens[i]) && (names.length === 0 || tokens[i].index - names.at(-1).end < 45)) {
            names.push(tokens[i++]);
        }
        if (names.length < 3 || new Set(names.map(({ id }) => id)).size !== names.length) {
            continue;
        }
        let run = [];
        for (let j = i; j < tokens.length && !isParty(tokens[j]) && tokens[j].index - names.at(-1).end < 4000; j++) {
            const { value, index } = tokens[j];
            if (value === undefined) {
                continue;
            }
            // Otherwise it's the next row - E.x. 5% 7% 1% BC 30% 34%
            run = run.length > 0 && index - run.at(-1).end < 6 && !/\p{L}/u.test(text.substring(run.at(-1).end, index)) ? [...run, tokens[j]] : [tokens[j]];
            if (run.length === names.length) {
                yield Object.fromEntries(names.map(({ id }, k) => [id, run[k].value]));
            }
        }
    }
}

/**
 * Finds the results of a poll in any text. A report can have those many times, such as for each region or older polls, so
 * this looks for every set of results that adds up
 *
 * @param parties the ids of the parties that can be in this poll
 * @return the results that it found. The first one is the most likely to be for everyone in this poll
 */
export function findCandidates(text, parties, country = "ca") {
    const tokens = getTokens(text, parties);
    const main = mainParties[country].filter(id => parties.includes(id));
    const least = country === "ie" ? 62 : minTotal; // There are a lot of independents in Ireland
    const mentions = {};
    tokens.filter(({ isPercent }) => isPercent).forEach(({ value }) => mentions[value] = (mentions[value] ?? 0) + 1);
    const candidates = [];
    const add = ({ results, other = 0, undecided = 0, index, end, isWhole = false, isOther = false }, bonus) => {
        const values = Object.values(results);
        const total = getTotal(results);
        if (total > maxTotal || !main.every(id => id in results) || Math.max(...values) > 65 || values.length < 2) {
            return;
        }
        const isComplete = isWhole || (total >= least && values.length >= 3);
        if (!isComplete && (total < 45 || bonus < 3)) {
            return;
        }
        const before = text.substring(Math.max(0, index - 200), index);
        const start = before.split(/[.!?] (?=[A-Z])/).at(-1); // Of the same sentence
        const inside = text.substring(index, end);
        const isSentence = bonus === 3;
        const score = values.length * 2 + bonus + (isComplete ? 6 : 0) + (isWhole || (total + other >= 95 && total + other < 103) ? 3 : 0) -
            (groups.test(isSentence ? start : start.slice(-60)) ? 7 : 0) - (groups.test(inside) ? (isSentence ? 5 : 2) : 0) -
            (isOther ? 7 : 0) - (undecided > 3 ? 6 : 0) -
            (/[Aa]ll [Vv]oters|[Ll]eaning [Vv]oters [Ww]ith [Uu]ndecided/.test(before) && !/[Dd]ecided/.test(before.slice(-60)) ? 3 : 0) -
            (otherQuestion.test(start) ? 6 : 0) - (otherQuestion.test(inside) ? 2 : 0) - (trend.test(before) ? 5 : 0) +
            (mainQuestion.test(before + inside) ? 5 : 0) + Math.min(2, main.reduce((sum, id) => sum + (mentions[results[id]] ?? 0), 0) / 4) -
            index / text.length * 6;
        candidates.push({ results, score, index });
    };
    for (const run of getRuns(readSentences(text, tokens), 420)) {
        add(run, 3);
    }
    for (const isBefore of [false, true]) {
        for (const needsPercent of [true, false]) {
            for (const run of getRuns(readPairs(text, tokens, isBefore, needsPercent), 260)) {
                add(run, needsPercent ? 2 : 0);
            }
        }
    }
    for (const column of [1, 2, 3]) {
        for (const run of getRuns(readPairs(text, tokens, false, true, column), 260)) {
            add(run, -3 - column / 2);
        }
    }
    for (const row of readRows(text, tokens)) {
        add(row, 1);
    }
    return candidates.sort((a, b) => b.score - a.score);
}

/**
 * Finds the results of every region, group, and older poll. See findCandidates for the ones of the poll itself
 */
export function findGroups(text, parties) {
    return [...readGroups(text, getTokens(text, parties))].filter(results => {
        const total = getTotal(results);
        return total >= 60 && total <= maxTotal && Object.keys(results).length > 2;
    });
}

const longMonths = ["Jan(?:\\.|uary|vier)?", "Feb(?:\\.|ruary)?|F[ée]v(?:\\.|rier)?", "Mar(?:\\.|ch|s)?", "Apr(?:\\.|il)?|Avr(?:\\.|il)?", "May|Mai", "June?|Juin",
    "July?|Juil(?:\\.|let)?", "Aug(?:\\.|ust)?|Ao[ûu]t", "Sept?(?:\\.|ember|embre)?", "Oct(?:\\.|ober|obre)?", "Nov(?:\\.|ember|embre)?", "D[ée]c(?:\\.|ember|embre)?"];

/**
 * Checks if a day is anywhere in the text. A report can have a lot of dates in it, and it's not always clear which one is
 * the last day of the poll
 */
export function mentionsDay(text, date) {
    const [year, month, day] = date.split("-").map(Number);
    const name = `(?:${longMonths[month - 1]})`;
    return new RegExp(`\\b${name} (?:\\d{1,2}(?:st|nd|rd|th)?(?:,? ?(?:to|and|&|-|–|—) ?|, )){0,3}(?:the )?0?${day}(?!\\d)|(?<!\\d)0?${day}(?:st|nd|rd|th|er)?(?: of)? ${name}\\b|` +
        `${year}[-/.]0?${month}[-/.] ?0?${day}(?!\\d)|(?<!\\d)0?${month}/0?${day}/(?:${year}|${String(year).slice(2)})`, "i").test(text);
}

/**
 * Checks if a number is anywhere in the text - E.x. 1,500 | 1 500 | 3.1 | 3,1
 */
export function mentionsNumber(text, number) {
    const [whole, decimals] = String(number).split(".");
    const pattern = whole.replace(/\B(?=(?:\d{3})+$)/g, "[, \u00a0]?") + (decimals ? `[.,]${decimals}` : "");
    return new RegExp(`(?<!\\d|\\d[.,])${pattern}(?:[.,]0+)?(?!\\d|[.,]\\d)`).test(text);
}

/**
 * Checks if a percentage is close to the name of a party. This includes the ones that aren't the result of the poll, or
 * that need more understanding of the sentence - E.x. Labour and the Greens are down one point, to 5% and 3% respectively
 */
export function mentionsResult(text, id, isResult, parties) {
    const tokens = getTokens(text, parties);
    return tokens.some((token, i) => {
        if (token.id !== id) {
            return false;
        }
        const before = tokens[i - 1];
        const after = tokens.slice(i + 1).values().take(8).filter(({ value }) => value !== undefined).take(3);
        return after.some(({ value, index }) => index - token.end < 90 && isResult(value)) ||
            (before?.value !== undefined && token.index - before.end < 30 && isResult(before.value));
    });
}

/**
 * Checks if a few numbers are next to each other. The names of the parties are often somewhere else in a chart, so this
 * doesn't know which number is from which party - E.x. 40% 34% 12% 7% 3% 2% 1% Decided Vote
 */
export function mentionsTogether(text, values, isSame) {
    const number = "\\d{1,2}(?:\\.\\d+)?(?![\\d.,]\\d) ?%?";
    const percentages = text.replace(/(?<= )\d{1,4} (?=\d{1,2}(?:\.\d+)?%)/g, ""); // How many people - E.x. 227 37% 258 41%
    const runs = percentages.matchAll(new RegExp(`(?<![\\d.,]|\\p{L})${number}(?:(?:(?<=%) ?|(?<= )| )${number}){${values.length - 1},}`, "gu"));
    const sorted = values.toSorted((a, b) => a - b);
    return runs.some(([run]) => {
        const numbers = run.match(/\d+(?:\.\d+)?/g).map(Number);
        // There can also be others and undecided
        return [0, 1, 2].some(extra => numbers.some((_, i) => {
            const part = numbers.slice(i, i + values.length + extra).sort((a, b) => a - b);
            let next = 0;
            return part.length === values.length + extra && sorted.every(value => {
                while (next < part.length && !isSame(value, part[next])) {
                    next++;
                }
                return next++ < part.length;
            });
        }));
    });
}

/**
 * Checks if the text names at least two parties. Otherwise it's not about a poll, such as when an old link now goes to the
 * homepage of a newspaper
 */
export function mentionsParties(text, parties) {
    return new Set(getTokens(text, parties).filter(isParty).map(({ id }) => id)).size > 1;
}

const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const writtenPercent = new RegExp(`(?<!\\band |-)\\b(${words.join("|")})(?= (?:per ?cent(?:age points)?|%))`, "gi");

function isPdf(file) {
    return Buffer.from(file.subarray(0, 1024)).toString("latin1").includes("%PDF-");
}

function loadPage(file) {
    const utf8 = new TextDecoder().decode(file);
    // Older webpages don't say that they use another encoding
    return cheerio.load(utf8.includes("\uFFFD") ? new TextDecoder("windows-1252").decode(file) : utf8);
}

/**
 * Gets the pdfs that a webpage links to, on the same website. Some only have images of their charts, and the numbers in there
 */
export function getLinkedPdfs(file, url) {
    if (isPdf(file)) {
        return [];
    }
    const $ = loadPage(file);
    const getHost = link => link.hostname.replace(/^www\./, "");
    const links = $("a[href], iframe[src], embed[src]").toArray()
        .map(element => URL.parse(($(element).attr("href") ?? $(element).attr("src")).trim(), url))
        .filter(link => link && /\.pdf$/i.test(link.pathname) && !/questionnaire/i.test(link.pathname) && getHost(link) === getHost(new URL(url)))
        .map(link => link.href);
    return [...new Set(links)];
}

/**
 * Gets the text of any file, with everything separated by single spaces
 *
 * @return the text, or null if it's an image
 */
export async function getAnyText(file) {
    let text;
    if (isPdf(file)) {
        text = (await extractText(await getDocumentProxy(file.slice(), { verbosity: 0 }))).text.join(" ");
    } else if (/^(?:GIF8|\x89PNG|\xff\xd8)/.test(Buffer.from(file.subarray(0, 4)).toString("latin1"))) {
        return null;
    } else {
        const $ = loadPage(file);
        $("script, style, noscript, #wm-ipp-base, nav, header, footer").remove();
        $("*").append(" ").prepend(" "); // Otherwise there's nothing between the cells of a table
        text = $("title").first().text() + " " + $("body").text();
    }
    text = text.replace(/\s+/g, " ");
    if (text.includes("Frequency Percent")) {
        text = text.replace(/(?<=\p{L}\)? )\d{1,4} (?=\d{1,3}\.\d )/gu, ""); // How many people - E.x. Liberal Party 871 35.3
    }
    // Newspapers write the small ones as words - E.x. nine per cent
    return text.replace(writtenPercent, word => words.indexOf(word.toLowerCase())).trim();
}

/**
 * Finds every number that a sentence has for a party. Articles can have something else in between them
 */
export function findMentions(text, parties) {
    const mentions = {};
    for (const { id, value } of readSentences(text, getTokens(text, parties))) {
        (mentions[id] ??= new Set()).add(value);
    }
    return mentions;
}

/**
 * Reads a report, or an article about one, without knowing its format
 *
 * @return what's most likely the result of the poll. Followed by everything else that could be a result in others, groups,
 * and mentions
 */
export function readAny(text, { url = "", parties, country = "ca" }) {
    const [best, ...others] = findCandidates(text, parties, country).map(({ results }) => results);
    return { end: findEnd(text, url), sample: findSample(text), marginOfError: findMargin(text), parties: best ?? {}, others, groups: findGroups(text, parties), mentions: findMentions(text, parties) };
}
