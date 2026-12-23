import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { Server as SocketServer } from "socket.io";
import { registerMixerSocketHandlers } from "../lib/socketHandlers.js";

const chatId = "10000000-0000-4000-8000-000000000010";
const userA = "10000000-0000-4000-8000-000000000001";
const userB = "10000000-0000-4000-8000-000000000002";
const outsider = "10000000-0000-4000-8000-000000000099";

function waitForEvent(socket, event, timeoutMs = 1500) {
    return new Promise((resolve) => {
        const timer = setTimeout(() => { socket.off(event, handler); resolve(undefined); }, timeoutMs);
        const handler = (data) => { clearTimeout(timer); socket.off(event, handler); resolve(data); };
        socket.once(event, handler);
    });
}

test("typing, read receipts and presence are membership-authorized and server-derived", { timeout: 10000 }, async () => {
    const frontendRoot = process.cwd().endsWith("/backend")
        ? path.resolve(process.cwd(), "../frontend")
        : path.resolve(process.cwd(), "frontend");
    const require = createRequire(import.meta.url);
    const { io: createClient } = require(path.join(frontendRoot, "node_modules/socket.io-client/build/cjs"));

    const httpServer = http.createServer();
    const io = new SocketServer(httpServer);
    const memberships = new Set([`${chatId}:${userA}`, `${chatId}:${userB}`]);
    const chatGateway = {
        async isMember({ chatId: c, userId }) { return memberships.has(`${c}:${userId}`); },
        async createMessage() { return null; },
    };
    io.use((socket, next) => {
        const token = socket.handshake.auth?.token;
        if (token === "tok-a") socket.data.resolvedUserId = userA;
        else if (token === "tok-b") socket.data.resolvedUserId = userB;
        else if (token === "tok-outsider") socket.data.resolvedUserId = outsider;
        else return next(new Error("Unauthorized"));
        socket.data.userId = socket.data.resolvedUserId;
        socket.data.accessToken = token;
        next();
    });
    registerMixerSocketHandlers(io, { chatGateway });
    await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const { port } = httpServer.address();
    const url = `http://127.0.0.1:${port}`;
    const connect = (token) => new Promise((resolve, reject) => {
        const client = createClient(url, { transports: ["websocket"], auth: { token }, reconnection: false });
        client.once("connect", () => resolve(client));
        client.once("connect_error", reject);
    });

    const a = await connect("tok-a");
    const b = await connect("tok-b");
    const out = await connect("tok-outsider");
    try {
        // Both members join the room.
        a.emit("dm:join", { chatId });
        b.emit("dm:join", { chatId });
        out.emit("dm:join", { chatId });
        await new Promise((r) => setTimeout(r, 120));

        // Typing from a member reaches b with server-derived userId a.
        const typingPromise = waitForEvent(b, "dm:typing");
        a.emit("dm:typing", { chatId, isTyping: true, userId: "spoofed-id" });
        const typing = await typingPromise;
        assert.deepEqual(typing, { chatId, userId: userA, isTyping: true });

        // Outsider typing is not authorized and must not reach members.
        const outsiderTyping = waitForEvent(b, "dm:typing", 250);
        out.emit("dm:typing", { chatId, isTyping: true });
        assert.equal(await outsiderTyping, undefined);

        // Read receipt: authenticated recipient emits; peers receive server-derived receipt.
        const readPromise = waitForEvent(a, "dm:read");
        b.emit("dm:read", { chatId, messageId: "m-1", userId: "spoofed" });
        const receipt = await readPromise;
        assert.equal(receipt.chatId, chatId);
        assert.equal(receipt.userId, userB);
        assert.equal(receipt.messageId, "m-1");
        assert.ok(typeof receipt.readAt === "string");

        // Outsider read receipt does not reach members.
        const outsiderRead = waitForEvent(a, "dm:read", 250);
        out.emit("dm:read", { chatId, messageId: "m-2" });
        assert.equal(await outsiderRead, undefined);

        // Presence: a subscribes; b receives online=true for userA.
        const onlinePromise = waitForEvent(b, "presence:update");
        a.emit("presence:subscribe", { chatId });
        const online = await onlinePromise;
        assert.equal(online.userId, userA);
        assert.equal(online.online, true);

        // Disconnect a -> b receives offline for userA.
        const offlinePromise = waitForEvent(b, "presence:update", 1000);
        a.disconnect();
        const offline = await offlinePromise;
        assert.equal(offline.userId, userA);
        assert.equal(offline.online, false);
    } finally {
        try { a.disconnect(); } catch {}
        try { b.disconnect(); } catch {}
        try { out.disconnect(); } catch {}
        await new Promise((r) => io.close(() => r()));
        await new Promise((r) => httpServer.close(() => r()));
    }
});
