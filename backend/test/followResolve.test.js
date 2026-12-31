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
import { FollowService } from "../src/follow/follow.service.js";
import { FollowController } from "../src/follow/follow.controller.js";
import followValidator from "../src/follow/validators/follow.validator.js";
import { IdentityService } from "../src/auth/identity.service.js";

const VIEWER_UUID = "11111111-1111-4111-8111-111111111111";
const PUBLIC_UUID = "22222222-2222-4222-8222-222222222222";
const PRIVATE_UUID = "33333333-3333-4333-8333-333333333333";
const BLOCKED_UUID = "44444444-4444-4444-8444-444444444444";
const UNMAPPED_UUID = "55555555-5555-4555-8555-555555555555";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-follow-resolve-"));
    const sequelize = new Sequelize({ dialect: "sqlite", storage: path.join(directory, "db.sqlite"), logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Follow = FollowModel(sequelize, DataTypes);
    const Block = BlockModel(sequelize, DataTypes);
    const Post = PostModel(sequelize, DataTypes);
    const Comment = CommentModel(sequelize, DataTypes);
    const PostReaction = PostReactionModel(sequelize, DataTypes);
    const CommentReaction = CommentReactionModel(sequelize, DataTypes);
    const models = { User, Follow, Block, Post, Comment, PostReaction, CommentReaction };
    Object.values(models).forEach((m) => { if (typeof m.associate === "function") m.associate(models); });
    await sequelize.sync();
    return { directory, sequelize, User, Follow, Block };
}

// Mirrors the production middleware: the viewer is resolved from the verified
// test header (standing in for the Supabase token) to a linked legacy row.
async function listen(app) {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const request = (method, route, viewerLegacyId, body) => new Promise((resolve, reject) => {
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const req = http.request({
            host: "127.0.0.1", port, path: route, method,
            headers: {
                ...(viewerLegacyId ? { "x-test-user": String(viewerLegacyId) } : {}),
                ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
            },
        }, (res) => {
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

function buildApp(db) {
    const service = new FollowService(db.User, db.Follow, SAFE_USER, db.Block);
    const controller = new FollowController(service, null);
    const identity = new IdentityService(db.User);
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
        const legacyId = Number(req.get("x-test-user"));
        if (legacyId) req.user = { id: legacyId };
        next();
    });
    app.get("/follow/resolve/:supabaseUuid", (req, res, next) => controller.resolveTarget(req, res, identity).catch(next));
    app.post("/follow/:id", (req, res, next) => followValidator(service, req, res, () => controller.follow(req, res).catch(next)).catch(next));
    app.get("/follow/status/:id", controller.getStatus);
    app.get("/follow/followers/:id", controller.getFollowers);
    app.get("/follow/following/:id", controller.getFollowing);
    app.delete("/follow/:id", controller.unfollow);
    return app;
}

async function seed(db) {
    const viewer = await db.User.create({ username: "viewer", password: "pw", supabase_id: VIEWER_UUID });
    const pub = await db.User.create({ username: "publicpat", password: "pw", supabase_id: PUBLIC_UUID, isAccountPrivate: false });
    const priv = await db.User.create({ username: "privateperry", password: "pw", supabase_id: PRIVATE_UUID, isAccountPrivate: true });
    const blocked = await db.User.create({ username: "blockedbo", password: "pw", supabase_id: BLOCKED_UUID, isAccountPrivate: false });
    await db.User.create({ username: "unmapped", password: "pw", isAccountPrivate: false });
    await db.Block.create({ blockerId: blocked.id, blockedId: viewer.id });
    return { viewer, pub, priv, blocked };
}

test("resolve: a mapped public user resolves to legacy id and minimal fields", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer, pub } = await seed(db);
        const res = await request("GET", `/follow/resolve/${PUBLIC_UUID}`, viewer.id);
        assert.equal(res.status, 200);
        assert.equal(res.body.legacyUserId, pub.id);
        assert.equal(res.body.username, "publicpat");
        assert.equal(res.body.isAccountPrivate, false);
        assert.equal(res.body.status, "none");
        // Only the minimum identity is exposed: no email, password, phone, or OTP.
        for (const forbidden of ["password", "email", "phone", "otp", "supabase_id"]) {
            assert.equal(Object.prototype.hasOwnProperty.call(res.body, forbidden), false, `must not expose ${forbidden}`);
        }
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("resolve: malformed, unmapped, unknown and blocked targets all return the same 404", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer } = await seed(db);
        const unknown = "66666666-6666-4666-8666-666666666666";
        const cases = [
            "not-a-uuid",
            "1234",
            UNMAPPED_UUID,
            unknown,
            BLOCKED_UUID,
        ];
        const bodies = [];
        for (const id of cases) {
            const res = await request("GET", `/follow/resolve/${id}`, viewer.id);
            assert.equal(res.status, 404, `${id} must be 404`);
            bodies.push(JSON.stringify(res.body));
        }
        // Identical response bodies: callers cannot distinguish missing from blocked.
        assert.equal(new Set(bodies).size, 1, "unavailable responses must be indistinguishable");
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("resolve: self-resolution is rejected the same as unavailable", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer } = await seed(db);
        const res = await request("GET", `/follow/resolve/${VIEWER_UUID}`, viewer.id);
        assert.equal(res.status, 404);
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("public follow then unfollow persists and reloads as following then none", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer, pub } = await seed(db);
        const follow = await request("POST", `/follow/${pub.id}`, viewer.id);
        assert.equal(follow.status, 200, JSON.stringify(follow.body));
        // Reload: a fresh status read reflects the persisted follow.
        let status = await request("GET", `/follow/status/${pub.id}`, viewer.id);
        assert.equal(status.body.status, "following");
        const counts = await request("GET", `/follow/followers/${pub.id}`, viewer.id);
        assert.equal(counts.body.followers.length, 1);

        // Duplicate POST toggles back (documented toggle semantics): clients must re-read status.
        const toggled = await request("POST", `/follow/${pub.id}`, viewer.id);
        assert.equal(toggled.status, 200);
        status = await request("GET", `/follow/status/${pub.id}`, viewer.id);
        assert.equal(status.body.status, "none");
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("private account: follow creates a pending request, not a following edge", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer, priv } = await seed(db);
        const req = await request("POST", `/follow/${priv.id}`, viewer.id);
        // Validator contract: a new private request is 201 { status: "Requested" };
        // the authoritative state is then read from /follow/status (pending).
        assert.equal(req.status, 201);
        assert.equal(req.body.status, "Requested");
        const status = await request("GET", `/follow/status/${priv.id}`, viewer.id);
        assert.equal(status.body.status, "pending");
        const followers = await request("GET", `/follow/followers/${priv.id}`, viewer.id);
        assert.equal(followers.body.followers.length, 0, "pending request must not count as a follower");
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("blocked pair cannot follow: POST is rejected with 403", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer, blocked } = await seed(db);
        const res = await request("POST", `/follow/${blocked.id}`, viewer.id);
        assert.equal(res.status, 403);
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
