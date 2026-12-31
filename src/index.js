import { update } from "./update.js";

await update({
    baseUrl: "https://api.pollsteraudit.ca/",
    websiteDir: "./website/",
    apiDir: "./api/",
    outputDir: "./output/"
});
console.log("Finished");
