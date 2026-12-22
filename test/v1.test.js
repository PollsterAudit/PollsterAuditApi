import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import axios from "axios";
import { WikipediaResolver } from "../src/sourceResolvers/WikipediaResolver.js";
import { loadJson, writeJsonToFile } from "../src/utils.mjs";
import { getPages } from "./pages/pages.js";

const expectedDirectory = new URL("expected/v1/", import.meta.url);

function readFiles(directory) {
    return Object.fromEntries(fs.readdirSync(directory, { recursive: true }).sort()
        .filter(file => file.endsWith(".json"))
        .map(file => [file.replaceAll("\\", "/"), fs.readFileSync(path.join(directory, file), "utf8")]));
}

test("the saved pages create the expected /v1/ files", async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pollster-v1-")) + "/";
    t.after(() => fs.rmSync(directory, { recursive: true }));
    const urls = new Map(getPages().map(({ year, url }) => [url, new URL(`pages/${year}.html`, import.meta.url)]));
    const { adapter } = axios.defaults;
    t.after(() => axios.defaults.adapter = adapter);
    axios.defaults.adapter = async config =>
        ({ data: fs.readFileSync(urls.get(config.url), "utf8"), status: 200, headers: {}, config });

    const context = {
        baseUrl: "https://api.pollsteraudit.ca/", apiVersion: 1, apiDir: directory + "missing/",
        mainDirectory: directory + "v1/", index: {}, citations: {}, pollsterIndex: []
    };
    await new WikipediaResolver(context).resolve(loadJson("../config/sources.json").sources);
    writeJsonToFile(context.mainDirectory, "index", context.index);
    writeJsonToFile(context.mainDirectory, "citations", context.citations);

    if (process.env.UPDATE_EXPECTED) {
        fs.rmSync(expectedDirectory, { recursive: true, force: true });
        fs.cpSync(context.mainDirectory, expectedDirectory, { recursive: true });
    }
    const files = readFiles(context.mainDirectory);
    const expected = readFiles(expectedDirectory.pathname);
    assert.deepEqual(Object.keys(files), Object.keys(expected));
    for (const file in expected) {
        assert.equal(files[file], expected[file], file);
    }
});
