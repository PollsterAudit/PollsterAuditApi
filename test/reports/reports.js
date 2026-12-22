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
    ].map(page => page.replaceAll("|", "\n"));
}

/**
 * Creates a pdf with the text of each page
 */
export function createPdf(pages) {
    const objects = ["<< /Type /Catalog /Pages 2 0 R >>",
        `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
    pages.forEach((page, i) => {
        const lines = page.split("\n").map(line =>
            `(${line.replaceAll("–", "\x96").replace(/[()\\]/g, "\\$&")}) Tj 0 -14 Td`);
        const content = `BT /F1 10 Tf 20 700 Td ${lines.join(" ")} ET`;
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
