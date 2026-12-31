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
import SavedPostModel from "../src/post/saved-post.model.js";
import { PostService } from "../src/post/post.service.js";
import { PostController } from "../src/post/post.controller.js";
import { applySavedPostsMigration } from "../migrations/run-saved-posts-migration.js";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-saved-"));
    const storage = path.join(directory, "database.sqlite");
    // Exercise the real SQLite schema via migration first for new DBs.
    await applySavedPostsMigration(storage);
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Follow = FollowModel(sequelize, DataTypes);
    const Post = PostModel(sequelize, DataTypes);
    const Comment = CommentModel(sequelize, DataTypes);
    const PostReaction = PostReactionModel(sequelize, DataTypes);
    const CommentReaction = CommentReactionModel(sequelize, DataTypes);
    const SavedPost = SavedPostModel(sequelize, DataTypes);
    const models = { User, Follow, Post, Comment, PostReaction, CommentReaction, SavedPost };
    Object.values(models).forEach((m) => { if (typeof m.associate === "function") m.associate(models); });
    await sequelize.sync();
    return { directory, sequelize, User, Follow, Post, Comment, PostReaction, CommentReaction, SavedPost };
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
    const postService = new PostService(
        db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER, db.Follow, db.SavedPost,
    );
    const postController = new PostController(postService);
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        const id = Number(req.get("x-test-user"));
        if (!id) return res.status(401).json({ message: "Unauthorized." });
        req.user = { id };
        next();
    });
    app.get("/saved", postController.getSavedPosts);
    app.post("/:postId/save", postController.savePost);
    app.delete("/:postId/save", postController.unsavePost);
    app.use((error, _req, res, _next) => {
        console.error("TEST_APP_ERROR", error?.name, error?.message);
        res.status(500).json({ message: error?.message });
    });
    return app;
}

test("saved posts: save, duplicate-safe, list, ownership, pagination, visibility, deletion", async () => {
    const db = await createDb();
    try {
        const alice = await db.User.create({ username: "alice", password: "" });
        const bob = await db.User.create({ username: "bob", password: "" });
        const carol = await db.User.create({ username: "carol", password: "" });
        await carol.update({ isAccountPrivate: true });

        // alice authors 3 public posts; carol authors 1 private post.
        const p1 = await db.Post.create({ authorId: alice.id, title: "a1", description: "" });
        const p2 = await db.Post.create({ authorId: alice.id, title: "a2", description: "" });
        const p3 = await db.Post.create({ authorId: alice.id, title: "a3", description: "" });
        const pc = await db.Post.create({ authorId: carol.id, title: "private c", description: "" });

        const app = makeApp(db);
        const { server, request } = await listen(app);
        try {
            // Unauthenticated -> 401
            assert.equal((await request("POST", `/${p1.id}/save`)).status, 401);

            // Save public post; duplicate save is idempotent (one row)
            assert.equal((await request("POST", `/${p1.id}/save`, bob.id)).status, 200);
            assert.equal((await request("POST", `/${p1.id}/save`, bob.id)).status, 200);
            assert.equal(await db.SavedPost.count({ where: { userId: bob.id, postId: p1.id } }), 1);

            // Invalid id -> 400, missing post -> 404
            assert.equal((await request("POST", `/0/save`, bob.id)).status, 400);
            assert.equal((await request("POST", `/999999/save`, bob.id)).status, 404);

            // Save private post without approved follow -> 403
            assert.equal((await request("POST", `/${pc.id}/save`, bob.id)).status, 403);
            assert.equal(await db.SavedPost.count({ where: { userId: bob.id, postId: pc.id } }), 0);

            // Approved follower can save the private post; saved list includes it.
            await db.Follow.create({ from: bob.id, to: carol.id, approved: true });
            assert.equal((await request("POST", `/${pc.id}/save`, bob.id)).status, 200);

            // Save remaining public posts for pagination test
            await request("POST", `/${p2.id}/save`, bob.id);
            await request("POST", `/${p3.id}/save`, bob.id);

            // alice saves a post too (independent ownership)
            await request("POST", `/${p1.id}/save`, alice.id);

            // bob's saved list (paginated): total 4, limit 2 -> 2 newest
            const page1 = await request("GET", "/saved?limit=2&offset=0", bob.id);
            assert.equal(page1.status, 200);
            assert.equal(page1.body.total, 4);
            assert.equal(page1.body.posts.length, 2);
            const page2 = await request("GET", "/saved?limit=2&offset=2", bob.id);
            assert.equal(page2.body.posts.length, 2);
            assert.equal(page2.body.total, 4);
            // alice only sees her own one saved post (no cross-user leakage)
            const aliceSaved = await request("GET", "/saved?limit=20&offset=0", alice.id);
            assert.equal(aliceSaved.body.total, 1);
            assert.equal(aliceSaved.body.posts[0].id, p1.id);

            // Unsave removes only bob's row; alice's independent save stays.
            assert.equal((await request("DELETE", `/${p1.id}/save`, bob.id)).status, 200);
            assert.equal(await db.SavedPost.count({ where: { userId: bob.id, postId: p1.id } }), 0);
            assert.equal(await db.SavedPost.count({ where: { userId: alice.id, postId: p1.id } }), 1);

            // Unsaving a non-saved post is idempotent (200 no-op).
            assert.equal((await request("DELETE", `/${p1.id}/save`, bob.id)).status, 200);

            // Deleted post cannot leak through saved list (cascade removes row).
            await request("POST", `/${p2.id}/save`, bob.id);
            await db.Post.destroy({ where: { id: p2.id } });
            const afterDelete = await request("GET", "/saved?limit=20&offset=0", bob.id);
            const ids = afterDelete.body.posts.map((p) => p.id);
            assert.ok(!ids.includes(p2.id), "deleted post must not appear in saved posts");

            // Removed follow revokes visibility: saved private post no longer listed.
            await db.Follow.destroy({ where: { from: bob.id, to: carol.id } });
            const afterRevoke = await request("GET", "/saved?limit=20&offset=0", bob.id);
            assert.ok(!afterRevoke.body.posts.some((p) => p.id === pc.id), "private post must not leak after follow removal");
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("saved posts: page size is clamped to 50 and every saved post is reachable by paging", async () => {
    const db = await createDb();
    const { server, request } = await listen(makeApp(db));
    try {
        const author = await db.User.create({ username: "author", password: "pw" });
        const reader = await db.User.create({ username: "reader", password: "pw" });
        const total = 60;
        const savedIds = [];
        for (let i = 0; i < total; i += 1) {
            const post = await db.Post.create({ title: `p${i}`, authorId: author.id, tags: [] });
            savedIds.push(post.id);
            const saved = await request("POST", `/${post.id}/save`, reader.id);
            assert.equal(saved.status, 200);
        }

        // Requests above the server cap are clamped to 50, and the response
        // reports the effective limit so clients can page correctly.
        const clamped = await request("GET", "/saved?limit=100&offset=0", reader.id);
        assert.equal(clamped.status, 200);
        assert.equal(clamped.body.limit, 50);
        assert.equal(clamped.body.posts.length, 50);
        assert.equal(clamped.body.total, total);

        // Paging with the effective limit returns every saved post exactly once.
        const seen = new Set();
        for (let offset = 0; offset < total; offset += 50) {
            const page = await request("GET", `/saved?limit=50&offset=${offset}`, reader.id);
            assert.equal(page.status, 200);
            for (const post of page.body.posts) {
                assert.ok(!seen.has(post.id), "no post may appear on two pages");
                seen.add(post.id);
            }
        }
        assert.equal(seen.size, total);
        for (const id of savedIds) assert.ok(seen.has(id), `saved post ${id} must be reachable`);
    } finally {
        await new Promise((resolve) => server.close(resolve));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
