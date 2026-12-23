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
import PostModel from "../src/post/post.model.js";
import CommentModel from "../src/comment/comment.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import { PostService } from "../src/post/post.service.js";
import { PostController } from "../src/post/post.controller.js";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-feed-privacy-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Follow = FollowModel(sequelize, DataTypes);
    const Post = PostModel(sequelize, DataTypes);
    const Comment = CommentModel(sequelize, DataTypes);
    const PostReaction = PostReactionModel(sequelize, DataTypes);
    const CommentReaction = CommentReactionModel(sequelize, DataTypes);
    const models = { User, Follow, Post, Comment, PostReaction, CommentReaction };
    Object.values(models).forEach((m) => { if (typeof m.associate === "function") m.associate(models); });
    await sequelize.sync();
    return { directory, sequelize, User, Follow, Post };
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const request = (route, userId) => new Promise((resolve, reject) => {
        const req = http.request({
            host: "127.0.0.1", port, path: route, method: "GET",
            headers: userId ? { "x-test-user": String(userId) } : {},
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

function makeHarness(db) {
    const postService = new PostService(
        db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER, db.Follow,
    );
    const controller = new PostController(postService);
    const app = express();
    app.use((req, res, next) => {
        const id = Number(req.get("x-test-user"));
        if (!id) return res.status(401).json({ message: "Unauthorized." });
        req.user = { id };
        next();
    });
    app.get("/posts", controller.getFeed);
    return app;
}

test("following feed excludes posts from private accounts the viewer is not approved to access", async () => {
    const db = await createDb();
    try {
        const alice = await db.User.create({ username: "alice", password: "", supabase_id: null });
        const bob = await db.User.create({ username: "bob", password: "" });
        await bob.update({ isAccountPrivate: true });
        const carol = await db.User.create({ username: "carol", password: "" });

        await db.Post.create({ authorId: alice.id, title: "alice open post", description: "" });
        await db.Post.create({ authorId: bob.id, title: "bob private post", description: "" });
        await db.Post.create({ authorId: carol.id, title: "carol public post", description: "" });

        // alice approved-follows bob; carol pending-follows bob; both follow alice.
        await db.Follow.create({ from: alice.id, to: bob.id, approved: true });
        await db.Follow.create({ from: carol.id, to: bob.id, approved: false });
        await db.Follow.create({ from: alice.id, to: carol.id, approved: true });
        await db.Follow.create({ from: carol.id, to: alice.id, approved: true });

        const app = makeHarness(db);
        const { server, request } = await listen(app);
        try {
            const aliceFeed = await request("/posts?scope=following", alice.id);
            assert.equal(aliceFeed.status, 200);
            const aliceTitles = aliceFeed.body.posts.map((p) => p.title);
            assert.ok(aliceTitles.includes("bob private post"), `approved follow of private account must be visible (got: ${JSON.stringify(aliceTitles)})`);
            assert.ok(aliceTitles.includes("carol public post"));
            assert.ok(aliceTitles.includes("alice open post"), "own posts must be visible");

            const carolFeed = await request("/posts?scope=following", carol.id);
            assert.equal(carolFeed.status, 200);
            const carolTitles = carolFeed.body.posts.map((p) => p.title);
            assert.ok(!carolTitles.includes("bob private post"), "pending follow of private account must NOT see their posts");
            assert.ok(carolTitles.includes("alice open post"));

            const bobFeed = await request("/posts?scope=following", bob.id);
            assert.equal(bobFeed.status, 200);
            const bobTitles = bobFeed.body.posts.map((p) => p.title);
            assert.ok(bobTitles.includes("bob private post"), "own private posts must be visible");
            assert.ok(!bobTitles.includes("alice open post"), "must not see unapproved followers' posts");
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("following feed fails closed (503) when the follow lookup fails", async () => {
    const db = await createDb();
    try {
        const alice = await db.User.create({ username: "alice", password: "", supabase_id: null });
        await db.Post.create({ authorId: alice.id, title: "alice post", description: "" });

        const app = makeHarness(db);
        // Simulate an outage in the follow lookup path.
        db.Follow.findAll = async () => { throw new Error("db unavailable"); };

        const { server, request } = await listen(app);
        try {
            const feed = await request("/posts?scope=following", alice.id);
            assert.equal(feed.status, 503, "privacy cannot be established -> fail closed");
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("following feed: removed relationship revokes access to private posts", async () => {
    const db = await createDb();
    try {
        const alice = await db.User.create({ username: "alice", password: "", supabase_id: null });
        const dave = await db.User.create({ username: "dave", password: "" });
        await dave.update({ isAccountPrivate: true });
        await db.Post.create({ authorId: alice.id, title: "alice post", description: "" });
        await db.Post.create({ authorId: dave.id, title: "dave private post", description: "" });

        const rel = await db.Follow.create({ from: alice.id, to: dave.id, approved: true });

        const app = makeHarness(db);
        const { server, request } = await listen(app);
        try {
            const before = await request("/posts?scope=following", alice.id);
            assert.equal(before.status, 200);
            const titlesBefore = before.body.posts.map((p) => p.title);
            assert.ok(titlesBefore.includes("dave private post"), "approved follower sees private posts");
            assert.ok(titlesBefore.includes("alice post"), "own post visible");

            // Remove the relationship (equivalent to unfollow/decline) -> access revoked.
            await rel.destroy();
            const after = await request("/posts?scope=following", alice.id);
            assert.equal(after.status, 200);
            const titlesAfter = after.body.posts.map((p) => p.title);
            assert.ok(!titlesAfter.includes("dave private post"), "removed relationship must revoke access");
            assert.ok(titlesAfter.includes("alice post"));
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
