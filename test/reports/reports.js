/**
 * Creates a report with the same layout as the ones from Nanos. The real ones are copyrighted, so these numbers are
 * made up. Each page is a string, using | for a new line.
 */
export function createReport({ date = "December 11, 2026", sample = "1,043", text = [], chart, results,
    methods = "(land- and cell-lines) telephone" } = {}) {
    const [lpc, cpc, ndp, bloc, green, ppc] = results ?? [40.1, 30.2, 15.3, 7.4, 4.5, 2];
    const format = number => number.toFixed(1);
    const labels = chart ?? [lpc, cpc, ndp, bloc, green, ppc];
    return [
        `Weekly report|Source: RDD dual frame ${methods} survey, weekly tracking|ending ${date}, n=${sample}, accurate 3.0|percentage points plus or minus, 19 times out of 20.`,
        `At a glance|Ballot – The latest Nanos federal ballot tracking has the Liberals at ${format(lpc)} per cent, the ` +
            `Conservatives|at ${format(cpc)} the NDP at ${format(ndp)} per cent, the Bloc at ${format(bloc)}, the Green Party at ` +
            `${format(green)} per cent and the|Peoples Party at ${format(ppc)} per cent.|Accessible Voters – Asked whether`,
        `National – Weekly Tracking|(Ending ${date}, n=900)|Ballot – LONG TERM|Question: Which party? [1ST CHOICE, 2ND ` +
            `CHOICE RANK]${labels.map(format).join("|")}|0.0|10.0|20.0|30.0|2014-08-29`,
        ...text
    ].map(addLines);
}

const addLines = page => typeof page === "string" ? page.replaceAll("|", "\n") : page;

/**
 * Creates the pages with the other questions in a report from Nanos. The chart has two bars for each issue, from 4 weeks ago
 * and this week
 */
export function createQuestionPages({ issues = [20, 18, 16.5, 9, 7, 6, 5, 4, 3, 2.5], leaders = [50.1, 25.2, 5.3, 3, 2.1, 1.1, 13.2],
    index = [60.1, 45.2, 35.3, 28.4, 34.5, 21.6] } = {}) {
    const format = number => number.toFixed(1);
    const names = ["Jobs", "Inflation", "Trump/US", "Healthcare", "Housing", "Crime", "Environment", "Unity", "Immigration", "Debt"];
    const [carney, poilievre, lewis, blanchet, may, bernier] = leaders.map(format);
    const [lpc, cpc, ndp, green, bloc, ppc] = index.map(format);
    return [
        [
            [350, 500, "WEEKLY TOP TEN ISSUES – FOUR WEEK CHANGE"],
            [280, 430, "What is your most important NATIONAL issue of concern? [UNPROMPTED]"], [200, 160, "0"], [195, 260, "10"],
            ...issues.flatMap((value, i) => [
                [230 + i * 71, 170 + 5 * (i % 3), format(1.5 + i)], [258 + i * 71, 165 + value * 10, format(value)], [225 + i * 71, 148, names[i]]
            ]),
            [297 + 71, 136, "Relations"], // The third name continues on the next line
            [520, 97, "November 13"], [610, 97, "December 11"]
        ],
        `Preferred Prime Minister – Nanos tracking has Carney as the preferred choice as PM at ${carney} per cent of Canadians ` +
            `followed by|Poilievre (${poilievre}%), Lewis (${lewis}%), Blanchet (${blanchet}%), May (${may}%), and Bernier (${bernier}%). ` +
            `Thirteen per cent of Canadians were unsure whom they preferred.|Nanos Party Power Index – The Index has the ` +
            `Liberals at ${lpc} points, followed by the Conservatives at ${cpc} points, the NDP with ${ndp} points, the|BQ ${bloc} points, ` +
            `the Greens ${green} points and the People’s Party ${ppc} points.|Qualities of a Good Political Leader – Trudeau`,
        "National – Preferred Prime Minister First Ranked Choice|PREFERRED PM – LONG TERM|Question: Who would you prefer for|Prime " +
            `Minister? [ROTATE PARTY LEADERS]${leaders.map(format).join("|")}|0.0|10.0|20.0|2013-08-10`,
        "PARTY POWER INDEX – LONG TERM|The index is a composite of the leadership qualities. " + `${index.map(format).join("|")}|0|10|20`
    ].map(addLines);
}

/**
 * Creates the text of a table in a pdf, with a column for each group. Rows are a label followed by a number for each column,
 * and null is an empty cell
 */
export function createTable({ y = 600, names, rows }) {
    const getX = column => 400 + column * 90;
    return [names, ...rows.map(([, ...values]) => values)].flatMap((cells, i) => [
        ...(i > 0 ? [[20, y - i * 14, rows[i - 1][0]]] : []),
        ...cells.flatMap((cell, column) => cell === null ? [] : [[getX(column), y - i * 14, String(cell)]])
    ]);
}

/**
 * Creates a webpage with an article. Tables are lists of rows, and anything else is a paragraph
 */
export function createPage(parts) {
    const createRow = cells => `<tr>${cells.map(cell => `<td>${cell}</td>`).join("")}</tr>`;
    return Buffer.from(`<html><body><article>${parts.map(part => typeof part === "string" ? `<p>${part}</p>` :
        `<div><table>${part.map(createRow).join("")}</table></div>`).join("")}</article></body></html>`);
}

/**
 * Creates a pdf with the text of each page, or a list of [x, y, text]
 */
export function createPdf(pages) {
    const objects = ["<< /Type /Catalog /Pages 2 0 R >>",
        `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
    pages.forEach((page, i) => {
        const write = text => `(${text.replaceAll("–", "\x96").replaceAll("’", "\x92").replace(/[()\\]/g, "\\$&")}) Tj`;
        const lines = typeof page === "string" ? `20 700 Td ${page.split("\n").map(line => `${write(line)} 0 -14 Td`).join(" ")}` :
            page.map(([x, y, text]) => `1 0 0 1 ${x} ${y} Tm ${write(text)}`).join(" ");
        const content = `BT /F1 10 Tf ${lines} ET`;
        objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 2000 800] /Contents ${5 + i * 2} 0 R ` +
            "/Resources << /Font << /F1 3 0 R >> >> >>",
            `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    });
    let pdf = "%PDF-1.4\n";
    const offsets = objects.map((object, i) => {
        const offset = pdf.length;
        pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
        return String(offset).padStart(10, "0") + " 00000 n \n";
    });
    const start = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join("")}` +
        `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
    return Buffer.from(pdf, "latin1");
}
