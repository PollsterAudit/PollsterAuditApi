import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import axios from "axios";
import { sendAlerts } from "../src/alerts.js";

const pollster = { type: "pollster", id: "new", text: "New" };
const source = { type: "source", id: "ca-federal-46/wikipedia", text: "ca-federal-46/wikipedia: Failed" };

async function run(t, alerts, sent, post = async () => {}) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pollster-alerts-"));
    t.after(() => fs.rmSync(directory, { recursive: true }));
    fs.writeFileSync(directory + "/alerts.json", JSON.stringify(sent));
    const request = t.mock.method(axios, "post", post);
    t.mock.method(console, "warn", () => {});
    const errors = t.mock.method(console, "error", () => {});
    const saved = await sendAlerts(alerts, directory + "/alerts.json", "https://example.com/secret");
    return {
        saved,
        messages: request.mock.calls.map(call => call.arguments[1]),
        errors: errors.mock.calls.map(call => call.arguments.join(" "))
    };
}

test("only new alerts are sent, using a single message", async t => {
    const known = { type: "pollster", id: "known", text: "Known" };
    const { saved, messages } = await run(t, [known, source, pollster, pollster], ["pollster:known", "pollster:gone"]);
    assert.equal(messages.length, 1);
    assert.deepEqual(messages[0].embeds.map(embed => embed.description), ["• New", "• ca-federal-46/wikipedia: Failed"]);
    assert.deepEqual(saved, ["pollster:known", "pollster:new", "source:ca-federal-46/wikipedia"]);
    assert.equal((await run(t, [known], ["pollster:known"])).messages.length, 0);
});

test("only new pollsters mention the role", async t => {
    assert.match((await run(t, [pollster], [])).messages[0].content, /^<@&\d+>$/);
    assert.equal((await run(t, [source], [])).messages[0].content, "");
});

test("long messages are cut off, since discord would reject them", async t => {
    const alerts = Array.from({ length: 200 }, (_, id) => ({ type: "conflict", id, text: "x".repeat(50) }));
    const { description } = (await run(t, alerts, [])).messages[0].embeds[0];
    assert.ok(description.length <= 4096);
    assert.match(description, /\.\.\. and \d+ more$/);
    // The whole message also has a limit
    const types = ["pollster", "source", "poll", "conflict"];
    const { embeds } = (await run(t, types.flatMap(type => alerts.map(alert => ({ ...alert, type }))), [])).messages[0];
    assert.equal(embeds.length, 4);
    assert.ok(embeds.reduce((total, embed) => total + embed.title.length + embed.description.length, 0) <= 6000);
});

test("discord being down doesn't stop the update, and gets retried", async t => {
    const fail = async () => { throw new Error("Request failed"); };
    const { saved, errors } = await run(t, [pollster, source], ["pollster:new"], fail);
    assert.deepEqual(saved, ["pollster:new"]);
    assert.equal(errors.length, 1);
    assert.ok(!errors[0].includes("secret"));
});
