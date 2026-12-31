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
import { filterPrivateAccountData } from "../middlewares/privacy.js";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-public-profile-"));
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
    return { directory, sequelize, User, Follow, Block, Post, Comment, PostReaction };
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const request = (route, viewerId) => new Promise((resolve, reject) => {
        const req = http.request({
            host: "127.0.0.1", port, path: route, method: "GET",
            headers: viewerId ? { "x-test-user": String(viewerId) } : {},
        }, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
                let body = null;
                const text = Buffer.concat(chunks).toString("utf8");
                try { body = text ? JSON.parse(text) : null; } catch { body = text; }
                resolve({ status: res.statusCode, body });
            });
        });
        req.on("error", reject);
        req.end();
    });
    return { server, request };
}

function buildApp(db) {
    const service = new AccountService(
        db.User, db.Follow, db.Post, db.Comment, db.PostReaction, null, null, db.sequelize, Sequelize.Op, SAFE_USER, db.Block,
    );
    const controller = new AccountController(service);
    const app = express();
    app.use((req, res, next) => {
        const id = Number(req.get("x-test-user"));
        if (!id) return res.status(401).json({ message: "Unauthorized." });
        req.user = { id };
        next();
    });
    app.get("/account/:username", filterPrivateAccountData(db.Follow), controller.getUserInfo);
    return app;
}

async function seed(db) {
    const viewer = await db.User.create({ username: "viewer", password: "" });
    const publicUser = await db.User.create({ username: "publicpat", firstName: "Pat", lastName: "Public", password: "", bio: "hello" });
    const privateUser = await db.User.create({ username: "privateperry", firstName: "Perry", lastName: "Private", password: "", isAccountPrivate: true });
    const blockedUser = await db.User.create({ username: "blockedbo", password: "" });
    await db.Post.create({ authorId: publicUser.id, title: "public post", description: "" });
    await db.Post.create({ authorId: privateUser.id, title: "private post", description: "" });
    return { viewer, publicUser, privateUser, blockedUser };
}

test("public profile: returns the requested user, not the viewer, with counts", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer, publicUser } = await seed(db);
        await db.Follow.create({ from: viewer.id, to: publicUser.id, approved: true });
        await db.Follow.create({ from: publicUser.id, to: viewer.id, approved: true });

        const res = await request("/account/publicpat", viewer.id);
        assert.equal(res.status, 200);
        assert.equal(res.body.user.username, "publicpat");
        assert.notEqual(res.body.user.id, viewer.id);
        assert.equal(res.body.counts.followers, 1);
        assert.equal(res.body.counts.following, 1);
        assert.equal(res.body.followStatus, true);
        assert.equal(res.body.followsMe, true);
        assert.equal(res.body.user.posts.length, 1);
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("public profile: private account redacts posts for a non-follower", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer } = await seed(db);
        const res = await request("/account/privateperry", viewer.id);
        assert.equal(res.status, 200);
        assert.equal(res.body.user.isAccountPrivate, true);
        assert.deepEqual(res.body.user.posts, []);
        assert.equal(res.body.followStatus, false);
        assert.equal(res.body.counts.followers, 0);
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("public profile: approved follower sees private account posts", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer, privateUser } = await seed(db);
        await db.Follow.create({ from: viewer.id, to: privateUser.id, approved: true });
        const res = await request("/account/privateperry", viewer.id);
        assert.equal(res.status, 200);
        assert.equal(res.body.user.posts.length, 1);
        assert.equal(res.body.followStatus, true);
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("public profile: blocked relationships in both directions return 404", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer, blockedUser } = await seed(db);
        await db.Block.create({ blockerId: viewer.id, blockedId: blockedUser.id });
        const res = await request("/account/blockedbo", viewer.id);
        assert.equal(res.status, 404);

        const other = await db.User.create({ username: "other", password: "" });
        await db.Block.create({ blockerId: other.id, blockedId: viewer.id });
        const res2 = await request("/account/other", viewer.id);
        assert.equal(res2.status, 404);
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("public profile: self access returns own profile", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer } = await seed(db);
        const res = await request("/account/viewer", viewer.id);
        assert.equal(res.status, 200);
        assert.equal(res.body.user.id, viewer.id);
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("public profile: unknown and deleted usernames return 404", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer } = await seed(db);
        const unknown = await request("/account/nobody", viewer.id);
        assert.equal(unknown.status, 404);

        const deleted = await db.User.create({ username: "gone", password: "" });
        await deleted.destroy();
        const deletedRes = await request("/account/gone", viewer.id);
        assert.equal(deletedRes.status, 404);
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("public profile: pending follow request does not grant post access or count as follower", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer, privateUser } = await seed(db);
        await db.Follow.create({ from: viewer.id, to: privateUser.id, approved: false });
        const res = await request("/account/privateperry", viewer.id);
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.user.posts, []);
        assert.equal(res.body.followStatus, false);
        assert.equal(res.body.requestSent, true);
        assert.equal(res.body.counts.followers, 0);
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("public profile: username resolves to the exact target id, not a neighbouring account", async () => {
    const db = await createDb();
    const { server, request } = await listen(buildApp(db));
    try {
        const { viewer, publicUser, privateUser } = await seed(db);
        const pat = await request("/account/publicpat", viewer.id);
        const perry = await request("/account/privateperry", viewer.id);
        assert.equal(pat.status, 200);
        assert.equal(perry.status, 200);
        assert.equal(pat.body.user.id, publicUser.id);
        assert.equal(perry.body.user.id, privateUser.id);
        assert.notEqual(pat.body.user.id, perry.body.user.id);
    } finally {
        await new Promise((r) => server.close(r));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
