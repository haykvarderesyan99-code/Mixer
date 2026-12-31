import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import express from "express";
import { Sequelize, DataTypes } from "sequelize";
import aiConversationModel from "../src/ai/ai-conversation.model.js";
import { AIConversationService } from "../src/ai/ai-conversation.service.js";
import { AIController } from "../src/ai/ai.controller.js";

const u1 = "10000000-0000-4000-8000-000000000011";
const u2 = "20000000-0000-4000-8000-000000000022";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-ai-conv-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const { AIConversation: Conv, AIConversationMessage: Msg } = aiConversationModel(sequelize, DataTypes);
    const models = { AIConversation: Conv, AIConversationMessage: Msg };
    Object.values(models).forEach((m) => { if (typeof m.associate === "function") m.associate(models); });
    await sequelize.sync();
    return { directory, sequelize, Conv, Msg };
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const request = (method, route, userId, body) => new Promise((resolve, reject) => {
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const req = http.request({
            host: "127.0.0.1", port, path: route, method,
            headers: {
                ...(userId ? { "x-test-user": String(userId) } : {}),
                ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
            },
        }, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
                let parsed = null;
                const text = Buffer.concat(chunks).toString("utf8");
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

function makeApp(db) {
    const service = new AIConversationService(db.Conv, db.Msg);
    const controller = new AIController(null, service);
    const app = express();
    app.use(express.json());
    // Simulate requireSupabaseUser: identity is derived server-side.
    app.use((req, res, next) => {
        const id = req.get("x-test-user");
        if (!id) return res.status(401).json({ message: "Unauthorized." });
        req.user = { id };
        next();
    });
    app.get("/ai/conversations", controller.listConversations);
    app.post("/ai/conversations", controller.createConversation);
    app.get("/ai/conversations/:id", controller.getMessages);
    app.delete("/ai/conversations/:id", controller.deleteConversation);
    return app;
}

test("AI conversations: persistence, ownership isolation, pagination, deletion", async () => {
    const db = await createDb();
    try {
        const app = makeApp(db);
        const { server, request } = await listen(app);
        try {
            // Unauthenticated -> 401
            assert.equal((await request("GET", "/ai/conversations")).status, 401);

            // u1 creates two conversations
            const a = await request("POST", "/ai/conversations", u1, { mode: "chat", title: "first", provider: "deepseek", model: "deepseek-flash" });
            assert.equal(a.status, 201);
            assert.equal(a.body.conversation.title, "first");
            const b = await request("POST", "/ai/conversations", u1, { mode: "rewrite" });
            assert.equal(b.status, 201);

            // Pagination + total scoped to owner
            const list = await request("GET", "/ai/conversations?limit=1&offset=0", u1);
            assert.equal(list.status, 200);
            assert.equal(list.body.total, 2);
            assert.equal(list.body.conversations.length, 1);

            // Invalid mode -> 400
            assert.equal((await request("POST", "/ai/conversations", u1, { mode: "nonsense" })).status, 400);

            // u2 cannot see u1's conversations (ownership isolation)
            const otherList = await request("GET", "/ai/conversations", u2);
            assert.equal(otherList.body.total, 0);
            assert.equal((await request("GET", `/ai/conversations/${a.body.conversation.id}`, u2)).status, 404);
            assert.equal((await request("DELETE", `/ai/conversations/${a.body.conversation.id}`, u2)).status, 404);

            // Append + list messages (persisted across requests), ordered
            const svc = new AIConversationService(db.Conv, db.Msg);
            await svc.appendMessage(u1, a.body.conversation.id, { role: "user", content: "hello" });
            await svc.appendMessage(u1, a.body.conversation.id, { role: "assistant", content: "hi there" });
            const msgs = await request("GET", `/ai/conversations/${a.body.conversation.id}`, u1);
            assert.equal(msgs.status, 200);
            assert.equal(msgs.body.messages.length, 2);
            assert.deepEqual(msgs.body.messages.map((m) => m.role), ["user", "assistant"]);

            // Cross-user message append is refused (returns null -> no row)
            assert.equal(await svc.appendMessage(u2, a.body.conversation.id, { role: "user", content: "spoof" }), null);

            // Invalid id -> 404
            assert.equal((await request("GET", "/ai/conversations/not-a-number", u1)).status, 404);

            // Delete own conversation cascades messages
            assert.equal((await request("DELETE", `/ai/conversations/${a.body.conversation.id}`, u1)).status, 200);
            assert.equal(await db.Conv.findByPk(a.body.conversation.id), null);
            assert.equal(await db.Msg.count({ where: { conversationId: a.body.conversation.id } }), 0);
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("AI conversation service enforces ownership at the service layer", async () => {
    const db = await createDb();
    try {
        const svc = new AIConversationService(db.Conv, db.Msg);
        const conv = await svc.create(u1, { mode: "chat", title: "  spaced  " });
        assert.equal(conv.title, "spaced");
        assert.equal(await svc.findOwned(u2, conv.id), null);
        assert.equal(await svc.listMessages(u2, conv.id), null);
        assert.equal(await svc.delete(u2, conv.id), false);
        assert.equal(await svc.list(u1, { limit: 10 }).then((r) => r.total), 1);
        // Title is bounded
        const long = await svc.create(u1, { title: "x".repeat(500) });
        assert.equal(long.title.length, 60);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});


test("AI streaming persists the authenticated user's actual latest prompt and rejects foreign conversations", async () => {
    const db = await createDb();
    try {
        const conversationService = new AIConversationService(db.Conv, db.Msg);
        const aiService = {
            async streamGenerate({ onChunk }) {
                onChunk("A streamed reply.");
                return { source: "test", model: "test-model" };
            },
        };
        const controller = new AIController(aiService, conversationService);
        const app = express();
        app.use(express.json());
        app.use((req, res, next) => {
            const id = req.get("x-test-user");
            if (!id) return res.status(401).json({ message: "Unauthorized." });
            req.user = { id };
            next();
        });
        app.post("/ai/stream", controller.streamGenerate);
        const { server, request } = await listen(app);
        try {
            const { id } = await conversationService.create(u1, { mode: "chat" });
            const prompt = "The real final prompt";
            const response = await request("POST", "/ai/stream", u1, {
                conversationId: id,
                messages: [
                    { role: "assistant", content: "Previous assistant answer" },
                    { role: "user", content: prompt },
                ],
            });
            assert.equal(response.status, 200);
            const { messages } = await conversationService.listMessages(u1, id);
            assert.deepEqual(messages.map((message) => [message.role, message.content]), [
                ["user", prompt],
                ["assistant", "A streamed reply."],
            ]);

            const foreign = await request("POST", "/ai/stream", u2, {
                conversationId: id,
                prompt: "Must not be persisted",
            });
            assert.equal(foreign.status, 404);
            assert.equal((await conversationService.listMessages(u1, id)).messages.length, 2);
        } finally {
            await new Promise((resolve) => server.close(resolve));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("AI models endpoint is protected and reports configured provider status without keys", async () => {
    const previousDeepSeekKey = process.env.DEEPSEEK_API_KEY;
    process.env.DEEPSEEK_API_KEY = "test-provider-key-that-must-not-leak";
    try {
        const controller = new AIController(null);
        const app = express();
        app.use((req, res, next) => {
            if (req.get("authorization") !== "Bearer test-supabase-token") {
                return res.status(401).json({ message: "Unauthorized." });
            }
            req.user = { id: u1 };
            next();
        });
        app.get("/ai/models", controller.models);
        app.get("/ai/models/check", controller.checkModels);
        const { server, request } = await listen(app);
        try {
            const anonymous = await request("GET", "/ai/models");
            assert.equal(anonymous.status, 401);

            const authenticated = await new Promise((resolve, reject) => {
                const { port } = server.address();
                http.get({ host: "127.0.0.1", port, path: "/ai/models", headers: { Authorization: "Bearer test-supabase-token" } }, (res) => {
                    const chunks = [];
                    res.on("data", (chunk) => chunks.push(chunk));
                    res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
                }).on("error", reject);
            });
            assert.equal(authenticated.status, 200);
            const deepseek = authenticated.body.providers.find((provider) => provider.provider === "deepseek");
            assert.equal(deepseek.configured, true);
            assert.equal(deepseek.status, "configured_unverified");
            assert.ok(!JSON.stringify(authenticated.body).includes("test-provider-key-that-must-not-leak"));

            const checked = await new Promise((resolve, reject) => {
                const { port } = server.address();
                const checkController = new AIController(null, null, {
                    modelChecker: async () => [{ provider: "deepseek", configured: true, status: "available" }],
                });
                app.get("/ai/models/check-test", checkController.checkModels);
                http.get({ host: "127.0.0.1", port, path: "/ai/models/check-test", headers: { Authorization: "Bearer test-supabase-token" } }, (res) => {
                    const chunks = [];
                    res.on("data", (chunk) => chunks.push(chunk));
                    res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
                }).on("error", reject);
            });
            assert.equal(checked.status, 200);
            assert.equal(checked.body.providers.find((provider) => provider.provider === "deepseek").status, "available");
            assert.ok(!JSON.stringify(checked.body).includes("test-provider-key-that-must-not-leak"));
        } finally {
            await new Promise((resolve) => server.close(resolve));
        }
    } finally {
        if (previousDeepSeekKey === undefined) delete process.env.DEEPSEEK_API_KEY;
        else process.env.DEEPSEEK_API_KEY = previousDeepSeekKey;
    }
});

function mockStreamReqRes(userId, body) {
    const req = {
        user: { id: userId },
        body,
        once: () => req,
        removeListener: () => req,
        aborted: false,
    };
    const chunks = [];
    const res = {
        statusCode: 200,
        writableEnded: false,
        destroyed: false,
        headers: {},
        writeHead(status, headers) { this.statusCode = status; this.headers = headers; },
        flushHeaders() {},
        write(chunk) { chunks.push(chunk); },
        end() { this.writableEnded = true; },
        on: () => res,
        once: () => res,
        removeListener: () => res,
    };
    return { req, res, chunks };
}

test("AI stream controller persists partial assistant output on abort and usage on success", async () => {
    const db = await createDb();
    try {
        const svc = new AIConversationService(db.Conv, db.Msg);
        const { id } = await svc.create(u1, { mode: "chat" });

        // Abort after a partial chunk: user + partial assistant must be persisted.
        const abortService = {
            async streamGenerate({ onChunk, signal }) {
                onChunk("partial reply");
                signal.abort();
                const error = new Error("aborted");
                error.name = "AbortError";
                error.code = "aborted";
                error.sentChunks = true;
                throw error;
            },
        };
        const abortController = new AIController(abortService, svc);
        const abortReqRes = mockStreamReqRes(u1, { conversationId: id, messages: [{ role: "user", content: "hi" }] });
        await abortController.streamGenerate(abortReqRes.req, abortReqRes.res);
        const partial = await svc.listMessages(u1, id);
        assert.equal(partial.messages.length, 2);
        assert.deepEqual(partial.messages.map((m) => m.role), ["user", "assistant"]);
        assert.equal(partial.messages[1].content, "partial reply");

        // Success with usage: user + full assistant persisted, usage in done event.
        const successService = {
            async streamGenerate({ onChunk }) {
                onChunk("full reply");
                return { source: "openai", model: "gpt-4o-mini", usage: { total_tokens: 9 } };
            },
        };
        const successController = new AIController(successService, svc);
        const successReqRes = mockStreamReqRes(u1, { conversationId: id, messages: [{ role: "user", content: "hi2" }] });
        await successController.streamGenerate(successReqRes.req, successReqRes.res);
        const doneChunk = successReqRes.chunks.join("");
        assert.ok(doneChunk.includes("full reply") || doneChunk.includes("gpt-4o-mini"));
        const final = await svc.listMessages(u1, id);
        assert.equal(final.messages.length, 4);
        assert.equal(final.messages[2].role, "user");
        assert.equal(final.messages[2].content, "hi2");
        assert.equal(final.messages[3].role, "assistant");
        assert.equal(final.messages[3].content, "full reply");
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("conversation creation validates provider/model pairs and stores blanks as null", async () => {
    const db = await createDb();
    try {
        const app = makeApp(db);
        const { server, request } = await listen(app);
        try {
            assert.equal((await request("POST", "/ai/conversations", u1, { mode: "chat", provider: "deepseek" })).status, 400);
            assert.equal((await request("POST", "/ai/conversations", u1, { mode: "chat", provider: "nope", model: "x" })).status, 400);
            assert.equal((await request("POST", "/ai/conversations", u1, { mode: "chat", provider: "deepseek", model: "nope" })).status, 400);
            assert.equal((await request("POST", "/ai/conversations", u1, { mode: "chat", model: "deepseek-flash" })).status, 400);
            const automatic = await request("POST", "/ai/conversations", u1, { mode: "chat", provider: "", model: "" });
            assert.equal(automatic.status, 201);
            assert.equal(automatic.body.conversation.provider, null);
            assert.equal(automatic.body.conversation.model, null);
            const explicit = await request("POST", "/ai/conversations", u1, { mode: "chat", provider: "deepseek", model: "deepseek-flash" });
            assert.equal(explicit.status, 201);
            assert.equal(explicit.body.conversation.provider, "deepseek");
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("stream persists the user message before generation and does not duplicate it on regenerate", async () => {
    const db = await createDb();
    try {
        const svc = new AIConversationService(db.Conv, db.Msg);
        const { id } = await svc.create(u1, { mode: "chat" });
        let messagesDuringStream = null;
        const service = {
            async streamGenerate({ onChunk }) {
                messagesDuringStream = await svc.listMessages(u1, id);
                onChunk("reply one");
                return { source: "test", model: "test-model" };
            },
        };
        const controller = new AIController(service, svc);
        const first = mockStreamReqRes(u1, { conversationId: id, messages: [{ role: "user", content: "same prompt" }] });
        await controller.streamGenerate(first.req, first.res);
        assert.equal(messagesDuringStream.messages.length, 1, "user message must be persisted before streaming");
        assert.equal(messagesDuringStream.messages[0].role, "user");

        // Regenerate resends the same latest user message: no duplicate user row.
        const second = mockStreamReqRes(u1, { conversationId: id, messages: [{ role: "user", content: "same prompt" }] });
        await controller.streamGenerate(second.req, second.res);
        const final = await svc.listMessages(u1, id);
        assert.deepEqual(final.messages.map((m) => m.role), ["user", "assistant", "assistant"]);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("stream persists tokenCount for user and assistant messages from provider usage", async () => {
    const db = await createDb();
    try {
        const svc = new AIConversationService(db.Conv, db.Msg);
        const { id } = await svc.create(u1, { mode: "chat" });
        const service = {
            async streamGenerate({ onChunk }) {
         onChunk("token reply");
                return { source: "test", model: "test-model", usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
            },
        };
        const controller = new AIController(service, svc);
        const rr = mockStreamReqRes(u1, { conversationId: id, prompt: "hello there" });
        await controller.streamGenerate(rr.req, rr.res);
        const { messages } = await svc.listMessages(u1, id);
        assert.equal(messages.length, 2);
        assert.equal(typeof messages[0].tokenCount, "number");
        assert.ok(messages[0].tokenCount > 0);
        assert.equal(messages[1].tokenCount, 15);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
