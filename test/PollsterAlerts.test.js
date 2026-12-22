import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import axios from "axios";

process.env.NEW_POLLSTER_DISCORD_WEBHOOK = "https://example.com/secret";
const { identifyUntaggedPollsters } = await import("../src/alerts/PollsterAlerts.js");

async function run(t, post) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pollster-alerts-")) + "/";
    t.after(() => fs.rmSync(directory, { recursive: true }));
    fs.mkdirSync(directory + "api/v1/_data/", { recursive: true });
    fs.writeFileSync(directory + "api/v1/_data/untagged-pollsters.json", JSON.stringify(["known"]));
    t.mock.method(axios, "post", post);
    t.mock.method(console, "log", () => {});
    const errors = t.mock.method(console, "error", () => {});
    const context = {
        apiDir: directory + "api/", apiVersion: 1, mainDirectory: directory + "output/",
        pollsterIndex: ["leger", "known", "new"]
    };
    await identifyUntaggedPollsters(context, [{ name: "Leger", alternatives: ["Léger"] }], true);
    return {
        saved: JSON.parse(fs.readFileSync(directory + "output/_data/untagged-pollsters.json", "utf8")),
        errors: errors.mock.calls.map(call => call.arguments.join(" "))
    };
}

test("only new pollsters are sent", async t => {
    const messages = [];
    const { saved } = await run(t, async (_, message) => messages.push(message));
    assert.deepEqual(messages.map(message => message.embeds[0].description), ["• new"]);
    assert.deepEqual(saved, ["known", "new"]);
});

test("discord being down doesn't stop the update, and gets retried", async t => {
    const { saved, errors } = await run(t, async () => { throw new Error("Request failed"); });
    assert.deepEqual(saved, ["known"]);
    assert.equal(errors.length, 1);
    assert.ok(!errors[0].includes("secret"));
});
