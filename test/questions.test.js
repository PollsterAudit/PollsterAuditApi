import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../src/compare.js";
import { getSchemaErrors } from "../src/schemas.js";
import { checkQuestions, createQuestions, getParty, getProblem } from "../src/sources/pollsters/questions.js";
import { isSoonAfter } from "../src/sources/pollsters/reading.js";
import { createPage, createPdf, createTable } from "./reports/reports.js";

const percent = values => values.map(value => typeof value === "number" ? `${value}%` : value);
const toPercent = rows => rows.map(([label, ...values]) => [label, ...percent(values)]);
const voteQuestion = "If an election was held today, which party would you vote for?";
const names = ["Total", "BC", "AB", "ON", "QC", "Male", "Female"];
const votes = [
    ["Liberal Party", 41, 38, 25, 45, 43, 40, 42], ["Conservative Party", 34, 36, 58, 35, 20, 38, 30],
    ["New Democratic Party", 13, 20, 12, 14, 9, 10, 16], ["Bloc Québécois", 8, null, null, null, 25, 8, 8], ["Green Party", 4, 6, 5, 6, 3, 4, 4]
];
const approval = [["Approve", 55, 52, 40, 57, 60, 53, 57], ["Disapprove", 35, 38, 52, 34, 29, 39, 31], ["Not sure", 10, 10, 8, 9, 11, 8, 12]];

async function parse(pollster, files, parties = {}) {
    const { questions, problems } = await handlers[pollster].parseQuestions(files, { parties });
    questions.forEach(question => assert.deepEqual(getSchemaErrors("data/poll#/definitions/question", question), []));
    return { questions, problems };
}

const getValues = ({ groups }, name) => groups.find(group => group.name === name)?.values;

test("reads every group of a table in a pdf", async () => {
    const { questions, problems } = await parse("research-co", [createPdf([
        [[20, 700, voteQuestion], ...createTable({ names, rows: toPercent(votes) })],
        [[20, 700, "Do you approve or disapprove of the performance of Mark Carney?"], ...createTable({ names, rows: toPercent(approval) })]
    ])]);
    assert.deepEqual(problems, []);
    assert.deepEqual(questions.map(({ topic, subject }) => [topic, subject]), [["vote", null], ["approval", "Mark Carney"]]);
    const [vote] = questions;
    assert.equal(vote.text, voteQuestion);
    assert.deepEqual(vote.answers.map(({ party }) => party), ["ca-lpc", "ca-cpc", "ca-ndp", "ca-bq", "ca-gpc"]);
    assert.deepEqual(vote.groups.map(({ type, region }) => region ?? type), ["all", "ca-bc", "ca-ab", "ca-on", "ca-qc", "gender", "gender"]);
    assert.deepEqual(getValues(vote, "QC"), [43, 20, 9, 25, 3]);
    assert.deepEqual(getValues(vote, "BC"), [38, 36, 20, null, 6]); // Never 0 if the cell is empty
});

test("reads the size of each group, and leaves out older polls", async () => {
    const { questions: [question] } = await parse("leger", [createPdf([[
        [20, 700, "Q2. Are you satisfied or dissatisfied with the Canadian government?"],
        ...createTable({ names: ["Total Canada", "QC", "ON", "Total June 2026", "Gap"], rows: [
            ["Weighted n=", "1,000", 400, 600, "1,020", null], ["Unweighted n=", "1,000", 450, 550, "1,020", null],
            ["TOTAL SATISFIED", "57%", "60%", "55%", "50%", "+7"], ["Very satisfied", "17%", "20%", "15%", "12%", "+5"],
            ["Somewhat satisfied", "40%", "40%", "40%", "38%", "+2"], ["Very dissatisfied", "43%", "40%", "45%", "50%", "-7"]
        ] })
    ]])]);
    assert.equal(question.topic, "government");
    assert.deepEqual(question.groups.map(({ name, sample, weighted }) => [name, sample, weighted]),
        [["Total Canada", 1000, 1000], ["QC", 450, 400], ["ON", 550, 600]]);
    assert.deepEqual(question.answers.map(({ net }) => net), [true, false, false, false]);
});

test("sizes below the answers are for the table above them", async () => {
    const createSized = (y, first, sizes) => [[20, y, `What is your opinion of ${first}?`], ...createTable({ y: y - 40, names: ["Total", "Male", "Female"], rows: [
        ["Favourable", "55%", "53%", "57%"], ["Unfavourable", "45%", "47%", "43%"], ["Unweighted Frequency", ...sizes], ["Weighted Frequency", ...sizes]
    ] })];
    const { questions } = await parse("pallas-data", [createPdf([
        createSized(700, "Mark Carney", [1000, 500, 500]), createSized(700, "Pierre Poilievre", [900, 450, 450])
    ])]);
    assert.deepEqual(questions.map(({ groups }) => groups.map(({ sample }) => sample)), [[1000, 500, 500], [900, 450, 450]]);
});

test("marks for small groups aren't an answer", async () => {
    const mark = ["", null, "*", "*", "*", null, null, null];
    const { questions, problems } = await parse("ipsos", [createPdf([
        [[20, 700, voteQuestion], ...createTable({ names, rows: [...toPercent(votes.slice(0, 2)), mark, ...toPercent(votes.slice(2)), mark] })]
    ])]);
    assert.deepEqual(problems, []);
    assert.deepEqual(questions[0].answers.map(({ party }) => party), ["ca-lpc", "ca-cpc", "ca-ndp", "ca-bq", "ca-gpc"]);
});

test("everyone and decided voters in the same table are two questions", async () => {
    const { questions } = await parse("leger", [createPdf([[
        [20, 700, "Q1. If federal elections were held today, for which political party would you be most likely to vote?"],
        ...createTable({ names: ["Total Canada", "Decided", "ON", "QC"], rows: [
            ["Liberal Party", "36%", "45%", "50%", "40%"], ["Conservative Party", "28%", "35%", "38%", "30%"],
            ["New Democratic Party", "16%", "20%", "12%", "30%"], ["I don't know", "20%", "-", "-", "-"]
        ] })
    ]])]);
    assert.deepEqual(questions.map(({ topic, groups }) => [topic, groups.map(({ name }) => name)]), [["vote-all", ["Total Canada"]], ["vote", ["Total", "ON", "QC"]]]);
    assert.deepEqual(getValues(questions[1], "Total"), [45, 35, 20]);
});

test("tables with a statement each are about that statement", async () => {
    const rows = toPercent(approval.map(([label, ...values]) => [{ Approve: "Met", Disapprove: "Fell short", "Not sure": "Not sure" }[label], ...values]));
    const createStatement = (y, statement) => [
        [20, y, `Q3. [${statement}] For each of the following, has the government met your expectations?`], ...createTable({ y: y - 40, names, rows })
    ];
    const { questions } = await parse("angus-reid", [createPdf([[...createStatement(700, "Cost of living"), ...createStatement(500, "Immigration")]])]);
    assert.deepEqual(questions.map(({ subject }) => subject), ["Cost of living", "Immigration"]);
});

test("a table that isn't clear is left out, and doesn't affect the others", async () => {
    const wrong = toPercent(approval).with(0, ["Approve", "15%", "52%", "40%", "57%", "60%", "53%", "57%"]);
    const { questions, problems } = await parse("research-co", [createPdf([
        [[20, 700, "Do you approve or disapprove of the performance of Mark Carney?"], ...createTable({ names, rows: wrong })],
        [[20, 700, voteQuestion], ...createTable({ names, rows: toPercent(votes) })]
    ])]);
    assert.deepEqual(questions.map(({ topic }) => topic), ["vote"]);
    assert.match(problems.join(), /adds up to 60/);
    // The vote was already read from the text of the report
    assert.match((await parse("research-co", [createPdf([[[20, 700, voteQuestion], ...createTable({ names, rows: toPercent(votes) })]])],
        { "ca-lpc": 48 })).problems.join(), /another result for ca-lpc/);
});

test("a question that doesn't say who or what it's about is left out", () => {
    const names = ["Approve", "Disapprove"];
    const createQuestion = ({ subject = null, text, answers = names }) => ({
        topic: "other", subject, text, unit: "percent", multiple: false, answers: answers.map(name => ({ name, party: null, net: false })),
        groups: [{ type: "all", name: "Total", region: null, sample: null, weighted: null, values: [60, 40] }]
    });
    const isUsed = question => checkQuestions([createQuestion(question)]).questions.length === 1;
    const text = "How do you feel about each of the following?";
    assert.equal(isUsed({ text }), false);
    assert.equal(isUsed({ text, subject: "Mark Carney" }), true);
    assert.equal(isUsed({ text, subject: "Base=Voters" }), false); // Only who was asked
    assert.equal(isUsed({ text, subject: "(weighted sample sizes)" }), false);
    assert.equal(isUsed({ text: "Would that be a positive or a negative impact?" }), false); // Needs the question before it
    assert.equal(isUsed({ text: "How do you feel when the following individuals speak?" }), false);
    assert.equal(isUsed({ text: "Which of the following people are you a fan of?" }), true); // Those are the answers
    // Two lines that were read as one
    assert.equal(isUsed({ text: "How committed are you?", answers: ["Very committed", "to the next election Fairly committed"] }), false);
    assert.equal(isUsed({ text: "How would you vote?", answers: ["Liberal", "another party"] }), true);
    assert.equal(isUsed({ text: "How would you vote?", answers: ["Conservative Party of Canada Liberal Party of", "Canada"] }), false);
    // The text of the next question
    assert.equal(isUsed({ text: "What do you think of these projects? Total QA2.5. And why are you unsatisfied?" }), false);
    assert.equal(isUsed({ text: "Is the following statement true or false?" }), false);
    assert.equal(isUsed({ text: "Which party are you leaning towards?", subject: "Rather not say in QF1" }), false);
    assert.equal(createQuestions({ names: ["Total"], rows: [{ label: "Yes", values: [60] }, { label: "No", values: [40] }], heading: "GOVTRUST" },
        { text: "Do you trust the government?" })[0].subject, null);
});

test("a table is only used once if its subject is different", () => {
    const text = "Are each of the following doing a good job?";
    const create = (subject, names, values, group = "Total") => ({
        topic: "other", subject, text, unit: "percent", multiple: false, answers: names.map(name => ({ name, party: null, net: false })),
        groups: [["all", "Total"], ["region", group]].map(([type, name]) => ({ type, name, region: null, sample: null, weighted: null, values }))
    });
    const names = ["Good", "Bad"];
    // The name of a group was read as a part of the subject
    const [merged, ...others] = checkQuestions([create("Mark Carney SK MB", names, [60, 40], "SK"), create("Mark Carney Minority", names, [60, 40], "QC"),
        create("Mark Carney", names, [60, 40], "ON"), create("Mark", names, [50, 50])]).questions;
    assert.deepEqual([merged.subject, merged.groups.map(({ name }) => name), others.length], ["Mark Carney", ["Total", "SK", "QC", "ON"], 1]);
    // A summary of the other tables
    const summaries = ["Good", "Top2box"].map(subject => ({ ...create(subject, ["Mark Carney", "Pierre Poilievre"], [60, 45]), multiple: true }));
    assert.deepEqual(checkQuestions([create("Mark Carney", names, [60, 40]), ...summaries]).questions.map(({ subject }) => subject), ["Mark Carney"]);
});

test("a region can leave out a small party, but not a large one", () => {
    const create = values => ({
        topic: "vote", unit: "percent", multiple: false, answers: ["Liberal", "Conservative", "Bloc"].map(name => ({ name, party: null, net: false })),
        groups: [["all", "Total", [50, 42, 8]], ["region", "Ontario", values]]
            .map(([type, name, values]) => ({ type, name, region: null, sample: null, weighted: null, values }))
    });
    assert.equal(getProblem(create([48, 44, null])), null);
    assert.match(getProblem(create([60, null, 4])), /adds up to 64\.0 for Ontario/);
});

test("a column that was read as another one doesn't match the total", () => {
    const createGroup = (type, name, weighted, values) => ({ type, name, region: null, sample: weighted, weighted, values });
    const create = male => ({
        topic: "approval", unit: "percent", multiple: false, answers: ["Yes", "No"].map(name => ({ name, party: null, net: false })),
        groups: [createGroup("all", "Total", 1000, [50, 50]), createGroup("gender", "Male", 500, male), createGroup("gender", "Female", 500, [55, 45])]
    });
    assert.equal(getProblem(create([45, 55])), null);
    assert.match(getProblem(create([60, 40])), /Male to Female don't match/);
});

test("reads charts that have a name for each result", async () => {
    const createChart = lines => createPdf([["Tracker", "Do you have a favourable or unfavourable view", "of Avi Lewis?", "60%", "50", "40", "Jul", "2025 Jul Oct", ...lines, "National Survey"]
        .map((text, i) => [20, 700 - i * 16, text])]);
    const { questions: [question] } = await parse("liaison-strategies", [createChart(["Unfavourable", "33%", "Favourable", "31%", "Not Sure", "30%", "Not Familiar", "With", "6%"])]);
    assert.equal(question.topic, "favourability");
    assert.equal(question.subject, "Avi Lewis");
    assert.deepEqual(question.answers.map(({ name }) => name), ["Unfavourable", "Favourable", "Not Sure", "Not Familiar With"]);
    assert.deepEqual(getValues(question, "Total"), [33, 31, 30, 6]);
    // We can't tell which name is for which result
    assert.deepEqual((await parse("liaison-strategies", [createChart(["33%", "31%", "36%", "Favourable", "Unfavourable", "Not Sure"])])).questions, []);
});

test("tables without a total use the chart before them", async () => {
    const question = "Do you think Canada is going in the right direction or wrong direction?";
    const rows = [["Right Direction", 48], ["Wrong Direction", 41], ["Don't know", 11]];
    const { questions } = await parse("mainstreet-research", [createPdf([
        [[20, 700, question], [20, 600, "48 %"], [20, 580, "41 %"], [20, 560, "11 %"]],
        [[20, 700, "broken out by region"], ...createTable({ names: ["Total", "BC", "ON"], rows: rows.map(([label]) => [label, "-", "-", "-"]) })]
    ])]);
    assert.deepEqual(questions.map(question => [question.topic, getValues(question, "Total")]), [["direction", [48, 41, 11]]]);
});

test("tables of a webpage can have the groups in the rows", async () => {
    const { questions } = await parse("abacus-data", [createPage([
        voteQuestion, [["", "Liberal", "Conservative", "NDP", "Bloc"], ["Canada", "44%", "36%", "12%", "8%"], ["Ontario", "48%", "40%", "12%", "0%"], ["Male", "42%", "40%", "10%", "8%"]],
        "Do you have a positive or negative impression of…?", [["", "Positive", "Neutral", "Negative"], ["Mark Carney", "50%", "20%", "30%"], ["Avi Lewis", "30%", "40%", "30%"]]
    ])]);
    assert.deepEqual(questions.map(({ topic, subject }) => [topic, subject]), [["vote", null], ["favourability", "Mark Carney"], ["favourability", "Avi Lewis"]]);
    assert.deepEqual(getValues(questions[0], "Ontario"), [48, 40, 12, 0]);
});

test("a table on a webpage doesn't use the question of another one", async () => {
    // The question of the second table is in an image
    const { questions, problems } = await parse("abacus-data", [createPage([
        voteQuestion, [["", "Canada"], ["Liberal", "44%"], ["Conservative", "36%"], ["NDP", "20%"]], [["", "Canada"], ["Yes", "60%"], ["No", "40%"]]
    ])]);
    assert.deepEqual(questions.map(({ topic }) => topic), ["vote"]);
    assert.match(problems.join(), /no question/);
});

test("only the pdfs with the tables of the same poll are used", () => {
    const url = "https://www.ekospolitics.com/index.php/2026/09/a-poll/";
    const uploads = "https://www.ekospolitics.com/wp-content/uploads/";
    const page = createPage([["20260915_datatables.pdf", "20260301_datatables.pdf", "20260915_report.pdf"].map(name => `<a href="${uploads}${name}">Tables</a>`).join(" ")]);
    assert.deepEqual(handlers.ekos.getLinked(page, url, { end: "2026-09-10" }), [`${uploads}20260915_datatables.pdf`]);
    assert.deepEqual(handlers.ekos.getLinked(createPdf(["Tables"]), url, { end: "2026-09-10" }), []);
    assert.equal(isSoonAfter("https://example.com/2026.09.09_Tables.pdf", "2026-09-10"), false);
    assert.equal(isSoonAfter("https://example.com/tables.pdf", "2026-09-10"), false);
});

test("parties with the same name use the country of the others", () => {
    assert.equal(getParty("Green Party"), null);
    assert.equal(getParty("Green Party", ["Liberal Party", "Conservative Party", "Green Party"]), "ca-gpc");
    assert.equal(getParty("Green Party", ["Fine Gael", "Sinn Féin", "Green Party"]), "ie-gp");
});
