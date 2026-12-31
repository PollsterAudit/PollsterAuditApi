import fs from "node:fs";
import { writeToFile } from "../utils.mjs";

function htmlPreprocessor(html, variables) {
    const variableRegex = /{{(?<variableName>\w*?)}}/gm;
    return html.replace(variableRegex, (match, variableName) => {
        if (variableName in variables) {
            return variables[variableName];
        }
        throw new Error(`Webpage uses an unknown variable: ${variableName}`);
    });
}

function createLandingPages(index, { baseUrl, websiteDir, outputDir }) {
    const currentDate = new Date();
    const dateModified = currentDate.toISOString().split('T')[0];
    // Create Main landing page
    const template = fs.readFileSync(websiteDir + "index.html", "utf8");
    const parts = [];
    let yearEndpoints = "";
    for (let year in index) {
        const pageUrl = baseUrl + "v1/" + year + "/";
        parts.push({
            "@type":"Dataset",
            "name": `Electoral Opinion Polling in ${year}`,
            "alternateName": `Vote Intention Dataset in ${year}`,
            "description": `Canadian Election Opinion Polling Dataset for the ${year} election year.`,
            "license": "https://github.com/PollsterAudit/PollsterAuditApi/blob/master/LICENSE",
            "spatialCoverage": "Canada",
            "countryOfOrigin": {
                "@type": "Country",
                "name": "Canada"
            },
            "isAccessibleForFree" : true,
            "isFamilyFriendly": true,
            "creator": {
                "@type":"Organization",
                "url": "https://pollsteraudit.ca/",
                "name":"Pollster Audit",
                "alternateName": "Pollster Audit API",
                "contactPoint":{
                    "@type":"ContactPoint",
                    "email":"contact@pollsteraudit.ca"
                },
                "logo": {
                    "@type": "ImageObject",
                    "url": "https://pollsteraudit.ca/assets/favicon/PollsterAudit_Logo.png"
                }
            },
            "url": pageUrl,
        });
        yearEndpoints += `<li><strong>${year}</strong><br/>` +
            `<a href="${pageUrl}">View Page</a><br/>` +
            `<small>Dataset of all opinion polling done for the ${year} election</small></li>`;
    }
    const variables = {
        "dateModified": dateModified,
        "parts": JSON.stringify(parts, null, 2),
        "yearEndpoint": yearEndpoints,
        "currentYear": currentDate.getFullYear()
    }
    writeToFile(outputDir, "index.html", htmlPreprocessor(template, variables));
    // Create year landing pages
    const yearTemplate = fs.readFileSync(websiteDir + "year-index.html", "utf8");
    for (let year in index) {
        const distributions = [];
        let endpoints = "";
        const yearElement = index[year];
        for (let period in yearElement) {
            if (period !== "range") {
                const periodElement = yearElement[period];
                const from = (new Date(periodElement["range"][0])).toISOString().split('T')[0];
                const to = (new Date(periodElement["range"][1])).toISOString().split('T')[0];
                distributions.push({
                    "@type":"DataDownload",
                    "encodingFormat":"JSON",
                    "contentUrl": periodElement["url"],
                    "name": year + " - " + periodElement["name"],
                    "dateModified": dateModified,
                    "temporalCoverage": from + "/" + to
                });
                endpoints += `<li><strong><code>/v1/${year}/${period}.json</code>` +
                    `</strong><br/><a href="${periodElement["url"]}" target="_blank">View JSON</a><br/>` +
                    `<small>Get opinion polling data between ${from} and ${to}</small></li>`;
            }
        }
        const from = new Date(yearElement["range"][0]).toISOString().split('T')[0];
        const to = new Date(yearElement["range"][1]).toISOString().split('T')[0];
        const keywords = `"${year}"`;
        const variables = {
            "dateModified": dateModified,
            "year": year,
            "keywords": keywords,
            "currentYear": currentDate.getFullYear(),
            "distributions": JSON.stringify(distributions, null, 2),
            "endpoints": endpoints,
            "temporalCoverage": from + "/" + to
        }
        writeToFile(outputDir + "v1/" + year + "/", "index.html", htmlPreprocessor(yearTemplate, variables));
    }
}

/**
 * Replaces the file name of each logo with its link
 */
export function linkLogos(pollsters, baseUrl) {
    return pollsters.map(pollster => pollster.logo ? { ...pollster, logo: `${baseUrl}logos/${pollster.logo}` } : pollster);
}

export function publishWebpages(index, paths) {
    const { websiteDir, outputDir } = paths;
    // Add CNAME
    writeToFile(outputDir, "CNAME", "api.pollsteraudit.ca", true);

    // Add api landing page - index.html
    createLandingPages(index, paths);

    // Add stylesheet used by api pages
    fs.copyFileSync(websiteDir + "style.css", outputDir + "style.css");

    // Add pollster logos
    fs.cpSync(websiteDir + "logos/", outputDir + "logos/", { recursive: true });

    // Add empty robots.txt
    writeToFile(outputDir, "robots.txt", "", true);
}
