// cheerio still needs isTag, which domutils removed in version 4. Everything else comes from the actual package
export * from "domutils-4";
export { isTag } from "domhandler";
