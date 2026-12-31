import { setProxy } from "./request.js";
import { update } from "./update.js";

setProxy();
await update({
    baseUrl: "https://api.pollsteraudit.ca/",
    websiteDir: "./website/",
    apiDir: "./api/",
    outputDir: "./output/"
});
console.log("Finished");
