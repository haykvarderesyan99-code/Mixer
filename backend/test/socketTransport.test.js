import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { Server as SocketServer } from "socket.io";
import fs from "node:fs";
import os from "node:os";
import jwt from "jsonwebtoken";
import { Sequelize, DataTypes } from "sequelize";
import UserModel from "../src/auth/auth.model.js";
import { IdentityService } from "../src/auth/identity.service.js";
import { createSocketAuthMiddleware } from "../lib/socketAuth.js";
import { registerMixerSocketHandlers } from "../lib/socketHandlers.js";

const chatId = "10000000-0000-4000-8000-000000000010";
const validA = "10000000-0000-4000-8000-000000000001";
const validB = "10000000-0000-4000-8000-000000000002";
const validC = "10000000-0000-4000-8000-000000000003";

function waitForEvent(socket, event, timeoutMs = 500) {
    return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                socket.off(event, handler);
                resolve(false);
            }
        }, timeoutMs);
        const handler = (payload) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(payload);
        };
        socket.on(event, handler);
    });
}

async function waitForSocketInRoom(io, room, socketId, timeoutMs = 1000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const sockets = await io.in(room).fetchSockets();
        if (sockets.some((socket) => socket.id === socketId)) return true;
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return false;
}

test(
    "real Socket.IO transport enforces call and DM membership, revocation, and reconnect",
    {
        timeout: 15000,
        skip: process.env.MIXER_SOCKET_TRANSPORT_TEST !== "1"
            ? "Set MIXER_SOCKET_TRANSPORT_TEST=1 in a normal local environment to run real Socket.IO transport."
            : false,
    },
    async () => {
    const frontendRoot = process.cwd().endsWith("/backend")
        ? path.resolve(process.cwd(), "../frontend")
        : path.resolve(process.cwd(), "frontend");
    const require = createRequire(import.meta.url);
    const { io: createClient } = require(path.join(frontendRoot, "node_modules/socket.io-client/build/cjs"));

    const httpServer = http.createServer();
    const io = new SocketServer(httpServer);
    const memberships = new Set([
        `${chatId}:${validA}`,
        `${chatId}:${validB}`,
        `${chatId}:${validC}`,
    ]);

    const chatGateway = {
        async isMember({ chatId: targetChatId, userId }) {
            return memberships.has(`${targetChatId}:${userId}`);
        },
        async createMessage({ chatId: targetChatId, userId, text }) {
            if (!memberships.has(`${targetChatId}:${userId}`)) return null;
            return {
                id: "transport-message-1",
                chat_id: targetChatId,
                sender_id: userId,
                content: text,
                created_at: new Date().toISOString(),
            };
        },
    };

    io.use((socket, next) => {
        const auth = socket.handshake.auth;
        const tokenUserMap = {
            "synthetic-token-a": validA,
            "synthetic-token-b": validB,
            "synthetic-token-c": validC,
        };
        const userId = typeof auth?.token === "string"
            ? tokenUserMap[auth.token]
            : undefined;
        if (!userId) return next(new Error("Unauthorized"));
        socket.data.userId = userId;
        socket.data.resolvedUserId = userId;
        socket.data.accessToken = auth.token;
        socket.data.authType = "supabase";
        next();
    });
    registerMixerSocketHandlers(io, { chatGateway });

    await Promise.race([
        new Promise((resolve, reject) => {
            httpServer.once("error", reject);
            httpServer.listen(0, "127.0.0.1", resolve);
        }),
        new Promise((_, reject) => setTimeout(
            () => reject(new Error("Loopback HTTP server listen timed out.")),
            3000,
        )),
    ]);
    const address = httpServer.address();
    if (!address || typeof address === "string") {
        throw new Error("Loopback Socket.IO server did not expose a TCP port.");
    }
    const serverUrl = `http://127.0.0.1:${address.port}`;

    function connect(token) {
        const client = createClient(serverUrl, {
            transports: ["websocket"],
            auth: {
                token,
            },
            reconnection: false,
        });
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("Socket.IO TCP connection timed out.")), 3000);
            client.once("connect", () => resolve(client));
            client.once("connect", () => clearTimeout(timer));
            client.once("connect_error", (error) => {
                clearTimeout(timer);
                reject(error);
            });
        });
    }

    let clientA;
    let clientB;
    let clientC;
    try {
        clientA = await connect("synthetic-token-a");
        clientB = await connect("synthetic-token-b");
        clientC = await connect("synthetic-token-c");

        memberships.delete(`${chatId}:${validC}`);
        const unauthorizedJoin = waitForEvent(clientC, "call:joined");
        clientC.emit("call:join", { room: chatId });
        assert.equal(await unauthorizedJoin, false);
        assert.equal((await io.in(`call:${chatId}`).fetchSockets()).length, 0);

        const unauthorizedSenderDelivery = waitForEvent(clientB, "call:offer");
        clientC.emit("call:offer", { room: chatId, offer: "unauthorized" });
        assert.equal(await unauthorizedSenderDelivery, false);

        memberships.add(`${chatId}:${validC}`);
        // No authorized participant is already in the call room. The join
        // acknowledgement must work for the first participant on its own.
        assert.equal((await io.in(`call:${chatId}`).fetchSockets()).length, 0);
        const clientBJoin = waitForEvent(clientB, "call:joined");
        clientB.emit("call:join", { room: chatId });
        assert.deepEqual(await clientBJoin, { room: chatId });
        assert.equal(
            (await io.in(`call:${chatId}`).fetchSockets()).some((socket) => socket.id === clientB.id),
            true,
        );

        const peerJoined = waitForEvent(clientB, "call:peer-joined");
        clientA.emit("call:join", { room: chatId });
        assert.ok(await peerJoined);

        for (const event of [
            "call:invite",
            "call:offer",
            "call:answer",
            "call:ice-candidate",
            "call:hangup",
        ]) {
            const delivered = waitForEvent(clientB, event);
            clientA.emit(event, { room: chatId, event });
            assert.ok(await delivered, `${event} should reach a valid member`);
        }

        memberships.delete(`${chatId}:${validB}`);
        for (const event of [
            "call:invite",
            "call:offer",
            "call:answer",
            "call:ice-candidate",
            "call:hangup",
        ]) {
            const delivered = waitForEvent(clientB, event);
            clientA.emit(event, { room: chatId, event });
            assert.equal(await delivered, false, `${event} must not reach a revoked member`);
        }
        assert.equal(
            (await io.in(`call:${chatId}`).fetchSockets()).some((socket) => socket.id === clientB.id),
            false,
        );

        const peerJoinedAfterRevocation = waitForEvent(clientB, "call:peer-joined");
        memberships.add(`${chatId}:${validB}`);
        memberships.delete(`${chatId}:${validB}`);
        clientC.emit("call:join", { room: chatId });
        assert.equal(await peerJoinedAfterRevocation, false);

        clientA.emit("dm:join", { chatId });
        assert.equal(await waitForSocketInRoom(io, `chat:${chatId}`, clientA.id), true);
        const authorizedDm = waitForEvent(clientA, "dm:message:new");
        clientA.emit("dm:message:send", { chatId, text: "authorized transport message" });
        assert.ok(await authorizedDm);

        memberships.delete(`${chatId}:${validA}`);
        const unauthorizedDm = waitForEvent(clientA, "dm:message:new");
        clientA.emit("dm:message:send", { chatId, text: "should not deliver" });
        assert.equal(await unauthorizedDm, false);

        memberships.add(`${chatId}:${validA}`);
        clientA.disconnect();
        const reconnectedA = await connect("synthetic-token-a");

        memberships.delete(`${chatId}:${validA}`);
        reconnectedA.emit("call:join", { room: chatId });
        const revokedReconnectDelivery = waitForEvent(reconnectedA, "call:invite");
        clientC.emit("call:invite", { room: chatId, reconnect: true });
        assert.equal(await revokedReconnectDelivery, false);
        reconnectedA.disconnect();
    } finally {
        clientA?.disconnect();
        clientB?.disconnect();
        clientC?.disconnect();
        try { io.close(); } catch {}
        try { httpServer.close(); } catch {}
    }
});

test(
    "real Socket.IO auth middleware accepts Supabase UUIDs and rejects legacy application JWTs",
    {
        timeout: 15000,
        skip: process.env.MIXER_SOCKET_TRANSPORT_TEST !== "1"
            ? "Set MIXER_SOCKET_TRANSPORT_TEST=1 in a normal local environment to run real Socket.IO transport."
            : false,
    },
    async () => {
        const frontendRoot = process.cwd().endsWith("/backend")
            ? path.resolve(process.cwd(), "../frontend")
            : path.resolve(process.cwd(), "frontend");
        const require = createRequire(import.meta.url);
        const { io: createClient } = require(path.join(frontendRoot, "node_modules/socket.io-client/build/cjs"));

        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-sock-auth-"));
        const storage = path.join(directory, "database.sqlite");
        const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
        const User = UserModel(sequelize, DataTypes);
        await sequelize.sync();
        const identityService = new IdentityService(User);

        const unmappedUser = await User.create({
            username: "legacy-unmapped",
            password: "hashed-password",
            supabase_id: null,
        });
        const mappedUser = await User.create({
            username: "legacy-mapped",
            password: "hashed-password",
            supabase_id: validA,
        });

        const previousUrl = process.env.SUPABASE_URL;
        const previousJwtSecret = process.env.JWT_SECRET;
        const previousSupabaseJwtSecret = process.env.SUPABASE_JWT_SECRET;
        process.env.SUPABASE_URL = "https://mixer-socket.test";
        process.env.JWT_SECRET = "socket-transport-legacy-secret";
        process.env.SUPABASE_JWT_SECRET = "socket-transport-supabase-hs256-secret";

        const makeSupabaseToken = (sub) => jwt.sign(
            {
                sub,
                role: "authenticated",
                aud: "authenticated",
                iss: "https://mixer-socket.test/auth/v1",
                exp: Math.floor(Date.now() / 1000) + 300,
            },
            process.env.SUPABASE_JWT_SECRET,
            { algorithm: "HS256" },
        );
        const makeLegacyToken = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { algorithm: "HS256" });

        const httpServer = http.createServer();
        const io = new SocketServer(httpServer);
        const memberships = new Set([`${chatId}:${validA}`]);

        io.use(createSocketAuthMiddleware({ identityService }));
        registerMixerSocketHandlers(io, {
            chatGateway: {
                async isMember({ chatId: targetChatId, userId, accessToken }) {
                    return Boolean(accessToken) && memberships.has(`${targetChatId}:${userId}`);
                },
                async createMessage({ chatId: targetChatId, userId, accessToken, text }) {
                    if (!accessToken || !memberships.has(`${targetChatId}:${userId}`)) return null;
                    return {
                        id: "msg-auth-1",
                        chat_id: targetChatId,
                        sender_id: userId,
                        content: text,
                        created_at: new Date().toISOString(),
                    };
                },
            },
        });

        await new Promise((resolve, reject) => {
            httpServer.once("error", reject);
            httpServer.listen(0, "127.0.0.1", resolve);
        });
        const address = httpServer.address();
        const serverUrl = `http://127.0.0.1:${address.port}`;

        const connectWith = (token) => new Promise((resolve, reject) => {
            const client = createClient(serverUrl, {
                transports: ["websocket"],
                auth: { token },
                reconnection: false,
            });
            const timer = setTimeout(() => reject(new Error("Connect timed out.")), 3000);
            client.once("connect", () => { clearTimeout(timer); resolve(client); });
            client.once("connect_error", (err) => {
                clearTimeout(timer);
                client.close();
                reject(err);
            });
        });

        let supaClient;
        try {
            // Legacy HS256 sockets, mapped or not, are no longer accepted.
            await assert.rejects(connectWith(makeLegacyToken(unmappedUser.id)), /Unauthorized/);
            await assert.rejects(connectWith(makeLegacyToken(mappedUser.id)), /Unauthorized/);

            // Supabase JWT user connects and succeeds for authorized chat
            supaClient = await connectWith(makeSupabaseToken(validA));
            const supaJoin = waitForEvent(supaClient, "call:joined");
            supaClient.emit("call:join", { room: chatId });
            assert.deepEqual(await supaJoin, { room: chatId });

            supaClient.emit("dm:join", { chatId });
            assert.equal(await waitForSocketInRoom(io, `chat:${chatId}`, supaClient.id), true);
            const dmPromise = waitForEvent(supaClient, "dm:message:new");
            supaClient.emit("dm:message:send", { chatId, text: "hello canonical" });
            const dm = await dmPromise;
            assert.equal(dm.userId, validA);
            assert.equal(dm.text, "hello canonical");

            // Reconnect with expired token fails closed
            supaClient.disconnect();
            const expiredToken = jwt.sign(
                {
                    sub: validA,
                    role: "authenticated",
                    aud: "authenticated",
                    iss: "https://mixer-socket.test/auth/v1",
                    exp: Math.floor(Date.now() / 1000) - 10,
                },
                process.env.SUPABASE_JWT_SECRET,
                { algorithm: "HS256" },
            );
            await assert.rejects(connectWith(expiredToken), /Unauthorized/);
        } finally {
            supaClient?.disconnect();
            try { io.close(); } catch {}
            try { httpServer.close(); } catch {}
            await sequelize.close();
            fs.rmSync(directory, { recursive: true, force: true });
            if (previousUrl === undefined) delete process.env.SUPABASE_URL;
            else process.env.SUPABASE_URL = previousUrl;
            if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
            else process.env.JWT_SECRET = previousJwtSecret;
            if (previousSupabaseJwtSecret === undefined) delete process.env.SUPABASE_JWT_SECRET;
            else process.env.SUPABASE_JWT_SECRET = previousSupabaseJwtSecret;
        }
    },
);
