import http from "node:http";
import https from "node:https";
import { Duplex } from "node:stream";
import tls from "node:tls";

// The proxy forwards connections over a WebSocket, using version 1 of the Wisp protocol:
// https://github.com/MercuryWorkshop/wisp-protocol/blob/main/protocol.md
const packets = { connect: 1, data: 2, continue: 3, close: 4 };
const tcp = 1;
const streamId = 1; // Every connection has its own WebSocket, so there's only one

function createPacket(type, payload) {
    const header = Buffer.alloc(5);
    header.writeUInt8(type, 0);
    header.writeUInt32LE(streamId, 1);
    return Buffer.concat([header, payload]);
}

/**
 * A connection to a website that goes through the proxy. Can be used like a socket
 */
class ProxyConnection extends Duplex {
    /**
     * @param socket a WebSocket that's already open
     * @param credit how many packets the proxy can still receive
     */
    constructor(socket, credit, host, port) {
        super();
        this.socket = socket;
        this.credit = credit;
        this.waiting = null;
        this.isFinished = false;
        socket.onmessage = ({ data }) => this.receive(Buffer.from(data));
        socket.onclose = () => this.finish();
        const target = Buffer.alloc(3);
        target.writeUInt8(tcp, 0);
        target.writeUInt16LE(port, 1);
        socket.send(createPacket(packets.connect, Buffer.concat([target, Buffer.from(host)])));
    }

    receive(packet) {
        if (this.isFinished) {
            return;
        }
        const type = packet[0];
        const payload = packet.subarray(5);
        if (type === packets.data) {
            this.push(payload);
        } else if (type === packets.continue && payload.length >= 4) {
            this.credit = payload.readUInt32LE(0);
            this.waiting?.();
        } else if (type === packets.close) {
            this.finish();
        }
    }

    // Closing it too early makes the request fail by itself, so this doesn't need the reason
    finish() {
        if (!this.isFinished) {
            this.isFinished = true;
            this.push(null);
        }
        this.socket.close();
    }

    _read() {}

    _write(chunk, _, callback) {
        if (this.credit <= 0) {
            this.waiting = () => {
                this.waiting = null;
                this._write(chunk, _, callback);
            };
            return;
        }
        this.credit--;
        this.socket.send(createPacket(packets.data, chunk));
        callback();
    }

    _destroy(error, callback) {
        this.isFinished = true;
        this.socket.close();
        callback(error);
    }

    // Requests expect these from a socket. They have their own timeout
    setTimeout() {
        return this;
    }

    setNoDelay() {
        return this;
    }

    setKeepAlive() {
        return this;
    }
}

/**
 * Creates the agents that send requests through the web proxy. HTTPS stays encrypted until the website, so the proxy can't
 * read it.
 *
 * @param url where the proxy is. Can also be only the domain
 * @param token the username and app password, separated by a colon
 * @param onUnavailable called when the proxy itself can't be used. It's not called when a website doesn't work
 */
export function createProxyAgents({ url, token, onUnavailable = () => {} }) {
    const address = new URL("/wisp/", url.includes("://") ? url : `wss://${url}`);
    const headers = { Authorization: `Basic ${Buffer.from(token).toString("base64")}` };

    const connect = (host, port) => new Promise((resolve, reject) => {
        const fail = () => {
            onUnavailable();
            reject(new Error("The web proxy isn't available")); // Without the details, since those have its address
        };
        const socket = new WebSocket(address, { headers });
        socket.binaryType = "arraybuffer";
        socket.onerror = socket.onclose = fail;
        // The proxy starts by saying how many packets it can receive
        socket.onmessage = ({ data }) => {
            const packet = Buffer.from(data);
            if (packet[0] !== packets.continue || packet.length < 9) {
                socket.close();
                fail();
                return;
            }
            socket.onerror = () => {}; // It also closes, which is handled by the connection
            resolve(new ProxyConnection(socket, packet.readUInt32LE(5), host, port));
        };
    });
    const createConnection = secure => ({ host, port, servername }, callback) => {
        connect(host, Number(port)).then(connection => callback(null, secure ?
            tls.connect({ socket: connection, servername: servername || host, ALPNProtocols: ["http/1.1"] }) : connection), callback);
    };
    return {
        httpAgent: Object.assign(new http.Agent(), { createConnection: createConnection(false) }),
        httpsAgent: Object.assign(new https.Agent(), { createConnection: createConnection(true) })
    };
}
