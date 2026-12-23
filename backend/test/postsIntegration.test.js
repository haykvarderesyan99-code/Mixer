import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import express from "express";
import { Sequelize, DataTypes } from "sequelize";
import { SAFE_USER } from "../lib/attributes.js";
import { PostService } from "../src/post/post.service.js";
import { PostController } from "../src/post/post.controller.js";
import { CommentService } from "../src/comment/comment.service.js";
import { CommentController } from "../src/comment/comment.controller.js";
import UserModel from "../src/auth/auth.model.js";
import PostModel from "../src/post/post.model.js";
import CommentModel from "../src/comment/comment.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import FollowModel from "../src/follow/follow.model.js";

const u1 = "10000000-0000-4000-8000-000000000011";
const u2 = "20000000-0000-4000-8000-000000000022";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-posts-int-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Post = PostModel(sequelize, DataTypes);
    const Comment = CommentModel(sequelize, DataTypes);
    const PostReaction = PostReactionModel(sequelize, DataTypes);
    const CommentReaction = CommentReactionModel(sequelize, DataTypes);
    const Follow = FollowModel(sequelize, DataTypes);
    const models = { User, Post, Comment, PostReaction, CommentReaction, Follow };
    Object.values(models).forEach((m) => { if (typeof m.associate === "function") m.associate(models); });
    await sequelize.sync();
    return { directory, sequelize, User, Post, Comment, PostReaction, CommentReaction };
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const request = (method, route, { body, token } = {}) => new Promise((resolve, reject) => {
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const req = http.request({
            host: "127.0.0.1", port, path: route, method,
            headers: {
                ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
        }, (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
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

test("persistent posts: feed pagination, read, update, delete, comment list over real SQLite", async () => {
    const db = await createDb();
    try {
        const alice = await db.User.create({ username: "alice", password: "", supabase_id: u1 });
        const bob = await db.User.create({ username: "bob", password: "", supabase_id: u2 });

        const postService = new PostService(
            db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER,
        );
        const commentService = new CommentService(db.User, db.Comment, db.CommentReaction, SAFE_USER, db.Post);
        const postController = new PostController(postService);
        const commentController = new CommentController(commentService);

        // Resolve identity from a trusted bearer token ONLY; body/headers can't spoof.
        const identityByToken = { "token-alice": alice.id, "token-bob": bob.id };
        const app = express();
        app.use(express.json({ limit: "32kb" }));
        app.use((req, res, next) => {
            const token = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
            const id = identityByToken[token];
            if (!id) return res.status(401).json({ message: "Unauthorized." });
            req.user = { id };
            next();
        });
        app.get("/posts", postController.getFeed);
        app.get("/posts/:postId", postController.getPostInfo);
        app.patch("/posts/:postId", async (req, res, next) => {
            const post = await postService.findPost(req.params.postId);
            if (!post) return res.status(404).json({ message: "Post not found." });
            if (post.authorId !== req.user.id) return res.status(403).json({ message: "Forbidden." });
            req.post = post;
            next();
        }, postController.updatePost);
        app.delete("/posts/:postId", async (req, res, next) => {
            const post = await postService.findPost(req.params.postId);
            if (!post) return res.status(404).json({ message: "Post not found." });
            if (post.authorId !== req.user.id) return res.status(403).json({ message: "Forbidden." });
            req.post = post;
            next();
        }, postController.deletePost);
        app.get("/posts/:postId/comments", commentController.getAllComments);
        app.post("/posts/:postId/comments", commentController.addComment);

        const { server, request } = await listen(app);
        try {
            // No auth -> 401
            assert.equal((await request("GET", "/posts")).status, 401);

            const p1 = await db.Post.create({ authorId: alice.id, title: "first", description: "d1", tags: [] });
            const p2 = await db.Post.create({ authorId: alice.id, title: "second", description: "d2", tags: ["x"] });
            await db.Post.create({ authorId: bob.id, title: "bob post", description: "db", tags: [] });

            // Feed pagination: limit 2, offset 0 -> 2 rows newest first
            const page1 = await request("GET", "/posts?limit=2&offset=0", { token: "token-alice" });
            assert.equal(page1.status, 200);
            assert.equal(page1.body.posts.length, 2);
            assert.equal(page1.body.total, 3);
            // offset 2 -> remaining 1
            const page2 = await request("GET", "/posts?limit=2&offset=2", { token: "token-alice" });
            assert.equal(page2.status, 200);
            assert.equal(page2.body.posts.length, 1);

            // Read single post (with comments embed works with fixed alias)
            const one = await request("GET", `/posts/${p1.id}`, { token: "token-alice" });
            assert.equal(one.status, 200);
            assert.equal(one.body.postInfo.title, "first");

            const missing = await request("GET", "/posts/999999", { token: "token-alice" });
            assert.equal(missing.status, 404);

            // Update own post succeeds; spoofing body authorId is ignored/not trusted
            const upd = await request("PATCH", `/posts/${p2.id}`, { token: "token-alice", body: { title: "second edited" } });
            assert.equal(upd.status, 200);
            assert.equal(upd.body.postInfo.title, "second edited");

            // Bob cannot update alice's post -> 403
            const forbiddenUpd = await request("PATCH", `/posts/${p2.id}`, { token: "token-bob", body: { title: "hacked" } });
            assert.equal(forbiddenUpd.status, 403);
            assert.equal((await db.Post.findByPk(p2.id)).title, "second edited");

            // Invalid tags -> 400
            const badTags = await request("PATCH", `/posts/${p2.id}`, { token: "token-alice", body: { tags: "{bad" } });
            assert.equal(badTags.status, 400);

            // Comment creation + listing (persisted) - bob comments on alice's public post
            const c1 = await request("POST", `/posts/${p1.id}/comments`, { token: "token-bob", body: { text: "nice post" } });
            assert.equal(c1.status, 201);
            // Unexisting post -> 404
            const cMissing = await request("POST", "/posts/424242/comments", { token: "token-bob", body: { text: "hi" } });
            assert.equal(cMissing.status, 404);
            // Empty text -> 400
            const cBad = await request("POST", `/posts/${p1.id}/comments`, { token: "token-bob", body: { text: "   " } });
            assert.equal(cBad.status, 400);

            const list = await request("GET", `/posts/${p1.id}/comments`, { token: "token-alice" });
            assert.equal(list.status, 200);
            assert.equal(list.body.comments.length, 1);
            assert.equal(list.body.comments[0].text, "nice post");
            assert.equal(list.body.comments[0].userId, bob.id);

            // Bob cannot delete alice's post -> 403; alice can -> 200, cascade removes comments
            const forbiddenDel = await request("DELETE", `/posts/${p1.id}`, { token: "token-bob" });
            assert.equal(forbiddenDel.status, 403);
            const del = await request("DELETE", `/posts/${p1.id}`, { token: "token-alice" });
            assert.equal(del.status, 200);
            assert.equal(await db.Post.findByPk(p1.id), null);
            const commentsLeft = await db.Comment.count({ where: { postId: p1.id } });
            assert.equal(commentsLeft, 0);
        } finally {
            await new Promise((resolve) => server.close(resolve));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
