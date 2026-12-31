import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import axios from "axios";
import { get, setProxy } from "../src/request.js";

const url = "http://pollster.example/report.pdf";
const token = "user:password";
const continuePacket = (id, credit) => {
    const packet = Buffer.alloc(9);
    packet.writeUInt8(3, 0);
    packet.writeUInt32LE(id, 1);
    packet.writeUInt32LE(credit, 5);
    return packet;
};

// Starts a website, and a proxy that sends every connection to it. The proxy can only receive one packet at a time
async function setup(t, { answer = (_, response) => response.end("From the proxy"), isAvailable = true, status = 403, code } = {}) {
    const website = http.createServer(answer).listen(0, "127.0.0.1");
    await new Promise(resolve => website.once("listening", resolve));
    const proxied = [];
    const { WebSocket } = globalThis;
    globalThis.WebSocket = class {
        constructor(address, { headers }) {
            assert.equal(address.href, "wss://proxy.example/wisp/");
            assert.equal(headers.Authorization, "Basic " + Buffer.from(token).toString("base64"));
            queueMicrotask(() => isAvailable ? this.reply(continuePacket(0, 1)) : this.onerror());
        }

        reply(packet) {
            this.onmessage({ data: new Uint8Array(packet).buffer });
        }

        send(packet) {
            if (packet[0] === 1) {
                proxied.push(`${packet.subarray(8)}:${packet.readUInt16LE(6)}`);
                this.connection = net.connect(website.address().port, "127.0.0.1");
                this.connection.on("data", data => this.reply(Buffer.concat([Buffer.from([2, 1, 0, 0, 0]), data])));
                this.connection.on("close", () => this.reply(Buffer.from([4, 1, 0, 0, 0, 2])));
            } else {
                this.connection.write(packet.subarray(5), () => this.reply(continuePacket(1, 1)));
            }
        }

        close() {
            this.connection?.destroy();
        }
    };
    const { get: request } = axios;
    let direct = 0;
    t.mock.method(axios, "get", async (requested, options) => {
        if (options.httpAgent) {
            return request.call(axios, requested, options);
        }
        direct++;
        throw Object.assign(new Error("Blocked"), code ? { code } : { response: { status } });
    });
    const logs = ["log", "warn"].map(method => t.mock.method(console, method, () => {}));
    setProxy({ url: "proxy.example", token });
    t.after(() => {
        globalThis.WebSocket = WebSocket;
        setProxy({ url: "", token: "" });
        website.close();
    });
    return { proxied, getDirect: () => direct, getLogs: () => logs.flatMap(log => log.mock.calls.map(call => call.arguments.join(" "))) };
}

test("requests that fail are sent again through the web proxy", async t => {
    const { proxied, getLogs } = await setup(t, { answer: (request, response) => response.end(request.headers["user-agent"].repeat(20000)) });
    const { data } = await get(url);
    assert.equal(data, "PollsterAuditBot/1.0".repeat(20000));
    assert.deepEqual(proxied, ["pollster.example:80"]);
    assert.deepEqual(getLogs(), ["Used the web proxy for pollster.example"]);
});

test("websites that don't respond at all also use the web proxy", async t => {
    await setup(t, { code: "ECONNRESET" });
    assert.equal((await get(url)).data, "From the proxy");
});

test("dead links and rate limits never use the web proxy", async t => {
    for (const status of [404, 410, 429]) {
        const { proxied } = await setup(t, { status });
        await assert.rejects(get(url), error => error.response.status === status);
        assert.deepEqual(proxied, []);
        t.mock.restoreAll();
    }
    const { proxied } = await setup(t, { code: "ECONNREFUSED" });
    await assert.rejects(get("https://web.archive.org/web/2015id_/" + url), { code: "ECONNREFUSED" });
    assert.deepEqual(proxied, []);
});

test("an answer through the web proxy is used, even if it's an error", async t => {
    await setup(t, { answer: (_, response) => response.writeHead(404).end() });
    await assert.rejects(get(url), error => error.response.status === 404);
});

test("the original error is used if the web proxy doesn't get an answer", async t => {
    await setup(t, { answer: request => request.socket.destroy() });
    await assert.rejects(get(url), error => error.response.status === 403);
});

test("the web proxy isn't used again once it's down, and its address is never logged", async t => {
    const { getDirect, getLogs } = await setup(t, { isAvailable: false });
    await assert.rejects(get(url), error => error.response.status === 403);
    const logs = getLogs().length;
    await assert.rejects(get(url), error => error.response.status === 403);
    assert.equal(getDirect(), 2);
    assert.equal(getLogs().length, logs);
    assert.ok(!getLogs().join().includes("proxy.example"));
});

test("nothing changes without the settings of the web proxy", async t => {
    const { proxied } = await setup(t);
    setProxy({ url: "proxy.example", token: "" });
    await assert.rejects(get(url), error => error.response.status === 403);
    assert.deepEqual(proxied, []);
});
