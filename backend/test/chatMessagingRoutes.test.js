import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import express from "express";
import { Sequelize, DataTypes } from "sequelize";
import { SAFE_USER } from "../lib/attributes.js";
import UserModel from "../src/auth/auth.model.js";
import FollowModel from "../src/follow/follow.model.js";
import BlockModel from "../src/follow/block.model.js";
import ChatModel from "../src/chat/chat.model.js";
import MemberModel from "../src/chat/member.model.js";
import MessageModel from "../src/chat/message.model.js";
import PostModel from "../src/post/post.model.js";
import CommentModel from "../src/comment/comment.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import { ChatService } from "../src/chat/chat.service.js";
import { ChatController } from "../src/chat/chat.controller.js";
import { IdentityService } from "../src/auth/identity.service.js";
import { createRequireLinkedSupabaseUser } from "../middlewares/identityAuthentication.js";
import getMessageValidator from "../src/chat/validators/get-message.validator.js";
import sendMessageValidator from "../src/chat/validators/send-message.validator.js";

const UUID_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UUID_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const UUID_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const UUID_UNMAPPED = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-chat-routes-"));
    const sequelize = new Sequelize({ dialect: "sqlite", storage: path.join(directory, "db.sqlite"), logging: false });
    const models = {
        User: UserModel(sequelize, DataTypes),
        Follow: FollowModel(sequelize, DataTypes),
        Block: BlockModel(sequelize, DataTypes),
        Chat: ChatModel(sequelize, DataTypes),
        Member: MemberModel(sequelize, DataTypes),
        Message: MessageModel(sequelize, DataTypes),
        Post: PostModel(sequelize, DataTypes),
        Comment: CommentModel(sequelize, DataTypes),
        PostReaction: PostReactionModel(sequelize, DataTypes),
        CommentReaction: CommentReactionModel(sequelize, DataTypes),
    };
    Object.values(models).forEach((m) => { if (typeof m.associate === "function") m.associate(models); });
    await sequelize.sync();
    return { directory, sequelize, ...models };
}

/**
 * Mounts the chat routes with the REAL production ingredients:
 *  - createRequireLinkedSupabaseUser (identity mapping, fail-closed)
 *  - the real send/get validators (membership, deleted partner, block checks)
 *  - the real ChatController and ChatService
 * Only the JWT verifier is stubbed, mapping "tok-<uuid>" to a Supabase claim.
 */
function buildChatApp(db) {
    const identity = new IdentityService(db.User);
    const service = new ChatService(
        db.Chat, db.Member, db.User, db.Message, db.Follow, db.Block, SAFE_USER, db.sequelize,
    );
    const controller = new ChatController(service);
    const verifyToken = async (token) => {
        if (!token.startsWith("tok-")) throw new Error("invalid token");
        return { sub: token.slice(4) };
    };
    const requireLinked = createRequireLinkedSupabaseUser({ verifyToken, identity });
    const app = express();
    app.use(express.json());
    app.use(requireLinked);
    app.get("/chats/:chatId/messages", (req, res, next) => getMessageValidator(service, req, res, next));
    app.get("/chats/:chatId/messages", controller.getMessages);
    app.post("/chats/:chatId/messages", (req, res, next) => sendMessageValidator(service, req, res, next));
    app.post("/chats/:chatId/messages", controller.sendMessage);
    return { app, service };
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const request = (method, route, token, body) => new Promise((resolve, reject) => {
        const headers = { ...(token ? { authorization: `Bearer ${token}` } : {}) };
        let payload = null;
        if (body !== undefined) {
            payload = JSON.stringify(body);
            headers["content-type"] = "application/json";
            headers["content-length"] = Buffer.byteLength(payload);
        }
        const req = http.request({ host: "127.0.0.1", port, path: route, method, headers }, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
                const text = Buffer.concat(chunks).toString("utf8");
                let parsed = null;
                try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
                resolve({ status: res.statusCode, body: parsed });
            });
        });
        req.on("error", reject);
        if (payload) req.write(payload);
        req.end();
    });
    return { server, request };
}

async function close(db, server) {
    await new Promise((r) => server.close(r));
    await db.sequelize.close();
    fs.rmSync(db.directory, { recursive: true, force: true });
}

async function seed(db) {
    const alice = await db.User.create({ username: "alice", password: "", supabase_id: UUID_A });
    const bob = await db.User.create({ username: "bob", password: "", supabase_id: UUID_B });
    const carol = await db.User.create({ username: "carol", password: "", supabase_id: UUID_C });
    const dm = await db.Chat.create({});
    await db.Member.bulkCreate([{ chatId: dm.id, userId: alice.id }, { chatId: dm.id, userId: bob.id }]);
    return { alice, bob, carol, dm };
}

test("authorized participant sends a message and it persists across a fresh request", async () => {
    const db = await createDb();
    const { app } = buildChatApp(db);
    const { server, request } = await listen(app);
    try {
        const { dm } = await seed(db);
        const sent = await request("POST", `/chats/${dm.id}/messages`, `tok-${UUID_A}`, { text: "hello bob" });
        assert.equal(sent.status, 201);
        assert.equal(sent.body.message.text, "hello bob");

        // Fresh request, no in-memory state reused: history must contain the message.
        const history = await request("GET", `/chats/${dm.id}/messages`, `tok-${UUID_B}`);
        assert.equal(history.status, 200);
        assert.equal(history.body.total, 1);
        assert.equal(history.body.messages[0].text, "hello bob");
    } finally {
        await close(db, server);
    }
});

test("non-member cannot retrieve conversation messages", async () => {
    const db = await createDb();
    const { app } = buildChatApp(db);
    const { server, request } = await listen(app);
    try {
        const { dm } = await seed(db);
        await db.Message.create({ chatId: dm.id, userId: (await db.User.findOne({ where: { username: "alice" } })).id, text: "private" });
        const res = await request("GET", `/chats/${dm.id}/messages`, `tok-${UUID_C}`);
        assert.equal(res.status, 403);
        assert.equal(res.body.messages, undefined);
    } finally {
        await close(db, server);
    }
});

test("non-member cannot send a message to a conversation (membership alone rejects, public partner)", async () => {
    const db = await createDb();
    const { app } = buildChatApp(db);
    const { server, request } = await listen(app);
    try {
        // Public partner: canMessageUser would allow it, so the only reason to
        // reject carol is that she is not a member of this conversation.
        const { dm } = await seed(db);
        const res = await request("POST", `/chats/${dm.id}/messages`, `tok-${UUID_C}`, { text: "intrude" });
        assert.equal(res.status, 403);
        assert.equal(res.body.message, "Forbidden");
        const count = await db.Message.count({ where: { chatId: dm.id } });
        assert.equal(count, 0, "rejected send must not persist");
    } finally {
        await close(db, server);
    }
});

test("unmapped Supabase identity fails closed before any chat route runs", async () => {
    const db = await createDb();
    const { app } = buildChatApp(db);
    const { server, request } = await listen(app);
    try {
        const { dm } = await seed(db);
        const get = await request("GET", `/chats/${dm.id}/messages`, `tok-${UUID_UNMAPPED}`);
        const post = await request("POST", `/chats/${dm.id}/messages`, `tok-${UUID_UNMAPPED}`, { text: "x" });
        assert.equal(get.status, 403);
        assert.equal(get.body.code, "identity_not_provisioned");
        assert.equal(post.status, 403);
        assert.equal(await db.Message.count(), 0);
    } finally {
        await close(db, server);
    }
});

test("missing bearer token is rejected with 401 on chat routes", async () => {
    const db = await createDb();
    const { app } = buildChatApp(db);
    const { server, request } = await listen(app);
    try {
        const { dm } = await seed(db);
        const res = await request("GET", `/chats/${dm.id}/messages`, null);
        assert.equal(res.status, 401);
    } finally {
        await close(db, server);
    }
});

test("group membership is enforced: only current members can read or write", async () => {
    const db = await createDb();
    const { app } = buildChatApp(db);
    const { server, request } = await listen(app);
    try {
        const { alice, bob, carol } = await seed(db);
        const group = await db.Chat.create({});
        await db.Member.bulkCreate([
            { chatId: group.id, userId: alice.id },
            { chatId: group.id, userId: bob.id },
            { chatId: group.id, userId: carol.id },
        ]);
        // Carol is removed from the group; she must lose access immediately.
        await db.Member.destroy({ where: { chatId: group.id, userId: carol.id } });

        const sentByAlice = await request("POST", `/chats/${group.id}/messages`, `tok-${UUID_A}`, { text: "group hi" });
        assert.equal(sentByAlice.status, 201);

        const readByCarol = await request("GET", `/chats/${group.id}/messages`, `tok-${UUID_C}`);
        assert.equal(readByCarol.status, 403);

        const sentByCarol = await request("POST", `/chats/${group.id}/messages`, `tok-${UUID_C}`, { text: "still here?" });
        assert.equal(sentByCarol.status, 403);

        const readByBob = await request("GET", `/chats/${group.id}/messages`, `tok-${UUID_B}`);
        assert.equal(readByBob.status, 200);
        assert.equal(readByBob.body.total, 1);
    } finally {
        await close(db, server);
    }
});

test("blocked pair cannot exchange messages in a direct conversation", async () => {
    const db = await createDb();
    const { app } = buildChatApp(db);
    const { server, request } = await listen(app);
    try {
        const { alice, bob, dm } = await seed(db);
        await db.Block.create({ blockerId: bob.id, blockedId: alice.id });
        const res = await request("POST", `/chats/${dm.id}/messages`, `tok-${UUID_A}`, { text: "blocked?" });
        assert.equal(res.status, 403);
        assert.equal(await db.Message.count({ where: { chatId: dm.id } }), 0);
    } finally {
        await close(db, server);
    }
});
