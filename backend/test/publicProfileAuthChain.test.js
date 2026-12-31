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
import PostModel from "../src/post/post.model.js";
import CommentModel from "../src/comment/comment.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import { AccountService } from "../src/account/account.service.js";
import { AccountController } from "../src/account/account.controller.js";
import { IdentityService } from "../src/auth/identity.service.js";
import { createRequireLinkedSupabaseUser } from "../middlewares/identityAuthentication.js";

const UUID_VIEWER = "11111111-1111-4111-8111-111111111111";
const UUID_OTHER = "22222222-2222-4222-8222-222222222222";
const UUID_UNMAPPED = "33333333-3333-4333-8333-333333333333";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-profile-chain-"));
    const sequelize = new Sequelize({ dialect: "sqlite", storage: path.join(directory, "db.sqlite"), logging: false });
    const models = {
        User: UserModel(sequelize, DataTypes),
        Follow: FollowModel(sequelize, DataTypes),
        Block: BlockModel(sequelize, DataTypes),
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
 * Mounts the REAL authentication chain used by accountRouter:
 * createRequireLinkedSupabaseUser -> IdentityService -> AccountController.
 * Only JWT verification is stubbed (token string -> Supabase UUID claim); the
 * UUID -> legacy mapping is resolved from the real Users table.
 */
function buildRouterLikeApp(db) {
    const identity = new IdentityService(db.User);
    const service = new AccountService(
        db.User, db.Follow, db.Post, db.Comment, db.PostReaction, null, null,
        db.sequelize, Sequelize.Op, SAFE_USER, db.Block,
    );
    const controller = new AccountController(service);
    const verifyToken = async (token) => {
        if (!token.startsWith("tok-")) throw new Error("invalid token");
        return { sub: token.slice(4) };
    };
    const requireLinked = createRequireLinkedSupabaseUser({ verifyToken, identity });
    const app = express();
    app.get("/account/:username", requireLinked, controller.getUserInfo);
    return app;
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const request = (route, token) => new Promise((resolve, reject) => {
        const headers = token ? { authorization: `Bearer ${token}` } : {};
        const req = http.request({ host: "127.0.0.1", port, path: route, method: "GET", headers }, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
                const text = Buffer.concat(chunks).toString("utf8");
                let body = null;
                try { body = text ? JSON.parse(text) : null; } catch { body = text; }
                resolve({ status: res.statusCode, body, text });
            });
        });
        req.on("error", reject);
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
    const viewer = await db.User.create({ username: "viewer", password: "", supabase_id: UUID_VIEWER });
    const pub = await db.User.create({ username: "pubpat", firstName: "Pat", password: "", supabase_id: UUID_OTHER });
    const priv = await db.User.create({
        username: "privperry", firstName: "Perry", password: "", isAccountPrivate: true,
        supabase_id: "44444444-4444-4444-8444-444444444444",
    });
    const suspended = await db.User.create({
        username: "suspsam", password: "", isSigninAllowed: false,
        supabase_id: "55555555-5555-4555-8555-555555555555",
    });
    await db.Post.create({ authorId: priv.id, title: "secret post", description: "" });
    await db.Post.create({ authorId: pub.id, title: "public post", description: "" });
    return { viewer, pub, priv, suspended };
}

test("D3: real auth chain resolves a mapped Supabase UUID to the legacy viewer", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildRouterLikeApp(db));
    try {
        await seed(db);
        const res = await request("/account/pubpat", `tok-${UUID_VIEWER}`);
        assert.equal(res.status, 200);
        assert.equal(res.body.user.username, "pubpat");
    } finally {
        await close(db, server);
    }
});

test("D3: unmapped Supabase UUID is rejected with 403 before any profile data is read", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildRouterLikeApp(db));
    try {
        await seed(db);
        const res = await request("/account/pubpat", `tok-${UUID_UNMAPPED}`);
        assert.equal(res.status, 403);
        assert.equal(res.body.code, "identity_not_provisioned");
        assert.equal(res.body.user, undefined);
    } finally {
        await close(db, server);
    }
});

test("D3: malformed Supabase UUID claim is rejected (no mapping guess)", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildRouterLikeApp(db));
    try {
        await seed(db);
        const res = await request("/account/pubpat", "tok-not-a-uuid");
        assert.equal(res.status, 403);
    } finally {
        await close(db, server);
    }
});

test("D3: missing bearer token is rejected with 401", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildRouterLikeApp(db));
    try {
        await seed(db);
        const res = await request("/account/pubpat", null);
        assert.equal(res.status, 401);
    } finally {
        await close(db, server);
    }
});

test("D3: duplicate-identity guard — a mapped UUID resolves to exactly one legacy row", async () => {
    const db = await createDb();
    try {
        await seed(db);
        const identity = new IdentityService(db.User);
        const found = await identity.resolveSupabaseUser(UUID_VIEWER);
        assert.equal(found.username, "viewer");
        const other = await identity.resolveSupabaseUser(UUID_OTHER);
        assert.equal(other.username, "pubpat");
        assert.notEqual(found.id, other.id);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("D2: suspended (isSigninAllowed=false) viewer cannot authenticate through the chain", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildRouterLikeApp(db));
    try {
        await seed(db);
        await db.User.update(
            { isSigninAllowed: false },
            { where: { username: "viewer" } },
        );
        const res = await request("/account/pubpat", `tok-${UUID_VIEWER}`);
        assert.equal(res.status, 403);
        assert.equal(res.body.code, "identity_not_provisioned");
    } finally {
        await close(db, server);
    }
});

test("D2: suspended target profile returns 404 to an active viewer", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildRouterLikeApp(db));
    try {
        await seed(db);
        const res = await request("/account/suspsam", `tok-${UUID_VIEWER}`);
        assert.equal(res.status, 404);
        assert.equal(res.body.user, undefined);
    } finally {
        await close(db, server);
    }
});

test("D1: private profile for a non-follower never loads posts (no fetch-then-hide)", async () => {
    const db = await createDb();
    const service = new AccountService(
        db.User, db.Follow, db.Post, db.Comment, db.PostReaction, null, null,
        db.sequelize, Sequelize.Op, SAFE_USER, db.Block,
    );
    const calls = [];
    const origFind = db.Post.findAll.bind(db.Post);
    db.Post.findAll = (...args) => { calls.push("post"); return origFind(...args); };
    try {
        const { viewer } = await seed(db);
        const result = await service.findPublicProfile("privperry", viewer.id);
        assert.equal(result.visibility, "restricted");
        assert.equal(result.user.posts, undefined);
        assert.equal(calls.length, 0);
    } finally {
        db.Post.findAll = origFind;
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("D4: response never contains email, phone, password, or unnecessary secret fields", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildRouterLikeApp(db));
    try {
        await seed(db);
        const pub = await request("/account/pubpat", `tok-${UUID_VIEWER}`);
        const priv = await request("/account/privperry", `tok-${UUID_VIEWER}`);
        for (const res of [pub, priv]) {
            assert.equal(res.status, 200);
            const text = res.text.toLowerCase();
            assert.ok(!text.includes('"email"'), "email must not be exposed");
            assert.ok(!text.includes('"phone"'), "phone must not be exposed");
            assert.ok(!text.includes('"password"'), "password must not be exposed");
            assert.ok(!text.includes('"supabase_id"'), "supabase_id must not be exposed");
            assert.ok(!text.includes('"otp"'), "otp must not be exposed");
        }
    } finally {
        await close(db, server);
    }
});
