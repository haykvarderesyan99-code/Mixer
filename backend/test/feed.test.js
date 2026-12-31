import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import express from "express";
import { Sequelize, DataTypes } from "sequelize";
import UserModel from "../src/auth/auth.model.js";
import PostModel from "../src/post/post.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import CommentModel from "../src/comment/comment.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import FollowModel from "../src/follow/follow.model.js";
import { PostService } from "../src/post/post.service.js";
import { PostController } from "../src/post/post.controller.js";
import { CommentService } from "../src/comment/comment.service.js";
import { CommentController } from "../src/comment/comment.controller.js";
import { SAFE_USER } from "../lib/attributes.js";

function createDatabase() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-feed-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Post = PostModel(sequelize, DataTypes);
    const PostReaction = PostReactionModel(sequelize, DataTypes);
    const Comment = CommentModel(sequelize, DataTypes);
    const CommentReaction = CommentReactionModel(sequelize, DataTypes);
    const Follow = FollowModel(sequelize, DataTypes);
    // Mirror config/database/index.js association wiring exactly.
    const models = { User, Post, Comment, PostReaction, CommentReaction, Follow, sequelize };
    Object.values(models).forEach((m) => {
        if (m && typeof m.associate === "function") m.associate(models);
    });
    return { directory, sequelize, User, Post, PostReaction, Comment, CommentReaction, Follow };
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const request = (requestPath, method = "GET") => new Promise((resolve, reject) => {
        const req = http.request({ host: "127.0.0.1", port, path: requestPath, method }, (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => {
                const text = Buffer.concat(chunks).toString("utf8");
                let body = null;
                try { body = text ? JSON.parse(text) : null; } catch { body = text; }
                resolve({ status: res.statusCode, body });
            });
        });
        req.on("error", reject);
        req.end();
    });
    return { server, request };
}

test("GET /posts returns a paginated persistent feed", async () => {
    const db = createDatabase();
    let server;
    try {
        await db.sequelize.sync();
        const author = await db.User.create({ username: "feed-author", password: "", supabase_id: null });
        const postService = new PostService(db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER);
        const postController = new PostController(postService);
        const app = express();
        app.use((req, _res, next) => { req.user = { id: author.id }; next(); });
        app.get("/posts", postController.getFeed);
        app.use((error, _req, res, _next) => {
            console.error("FEED_TEST_ERROR:", error.message);
            res.status(500).json({ message: "test error" });
        });
        let request;
        ({ server, request } = await listen(app));

        // Empty feed
        const empty = await request("/posts");
        assert.equal(empty.status, 200);
        assert.deepEqual(empty.body.posts, []);
        assert.equal(empty.body.total, 0);

        // Create three posts and verify ordering + pagination.
        for (const [index, title] of ["alpha", "beta", "gamma"].entries()) {
            await postService.createPost(title, "description", author.id, null, [], null);
        }
        const firstPage = await request("/posts?limit=2&offset=0");
        assert.equal(firstPage.status, 200);
        assert.equal(firstPage.body.posts.length, 2);
        assert.equal(firstPage.body.total, 3);
        const secondPage = await request("/posts?limit=2&offset=2");
        assert.equal(secondPage.body.posts.length, 1);
        const titles = [...firstPage.body.posts, ...secondPage.body.posts].map((p) => p.title);
        assert.deepEqual(titles.sort(), ["alpha", "beta", "gamma"]);
        assert.ok(firstPage.body.posts[0].author);

        // Invalid pagination is clamped, not crashed.
        const clamped = await request("/posts?limit=abc&offset=-5");
        assert.equal(clamped.status, 200);
    } finally {
        if (server) await new Promise((resolve) => server.close(resolve));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("GET /posts?scope=mine returns only the viewer's own posts with an exact total", async () => {
    const db = createDatabase();
    let server;
    try {
        await db.sequelize.sync();
        const me = await db.User.create({ username: "mine-me", password: "" });
        const other = await db.User.create({ username: "mine-other", password: "" });
        const postService = new PostService(db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER);
        const postController = new PostController(postService);
        const app = express();
        app.use((req, _res, next) => { req.user = { id: me.id }; next(); });
        app.get("/posts", postController.getFeed);
        let request;
        ({ server, request } = await listen(app));

        await postService.createPost("my post 1", "", me.id, null, [], null);
        await postService.createPost("my post 2", "", me.id, null, [], null);
        await postService.createPost("other post", "", other.id, null, [], null);

        const mine = await request("/posts?scope=mine");
        assert.equal(mine.status, 200);
        assert.equal(mine.body.total, 2, "total must count only the viewer's posts");
        const titles = mine.body.posts.map((p) => p.title);
        assert.ok(titles.every((t) => t.startsWith("my post")), `unexpected posts: ${JSON.stringify(titles)}`);
        assert.ok(!titles.includes("other post"), "other users' posts must not appear in scope=mine");

        // Pagination applies within the viewer's own posts.
        const page = await request("/posts?scope=mine&limit=1&offset=1");
        assert.equal(page.status, 200);
        assert.equal(page.body.posts.length, 1);
        assert.equal(page.body.total, 2);
    } finally {
        if (server) await new Promise((resolve) => server.close(resolve));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("GET /posts/:postId/comments returns comments for an existing post and 400 for bad ids", async () => {
    const db = createDatabase();
    let server;
    try {
        await db.sequelize.sync();
        const author = await db.User.create({ username: "comment-author", password: "", supabase_id: null });
        const commenter = await db.User.create({ username: "commenter", password: "", supabase_id: null });
        const post = await db.Post.create({ title: "commented", description: "", authorId: author.id, supabaseId: null });
        const commentService = new CommentService(db.User, db.Comment, db.CommentReaction, SAFE_USER, db.Post);
        const commentController = new CommentController(commentService);
        const app = express();
        app.use((req, _res, next) => { req.user = { id: commenter.id }; next(); });
        app.get("/posts/:postId/comments", commentController.getAllComments);
        let request;
        ({ server, request } = await listen(app));

        const badId = await request("/posts/not-a-number/comments");
        assert.equal(badId.status, 400);

        const list = await request(`/posts/${post.id}/comments`);
        assert.equal(list.status, 200);
        assert.deepEqual(list.body.comments, []);

        await commentService.createComment(post.id, commenter.id, "first");
        const afterCreate = await request(`/posts/${post.id}/comments`);
        assert.equal(afterCreate.status, 200);
        assert.equal(afterCreate.body.comments.length, 1);
        assert.equal(afterCreate.body.comments[0].text, "first");
    } finally {
        if (server) await new Promise((resolve) => server.close(resolve));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("POST /posts persists and GET /posts/:postId retrieves an individual post", async () => {
    const db = createDatabase();
    let server;
    try {
        await db.sequelize.sync();
        const author = await db.User.create({ username: "single-author", password: "", supabase_id: null });
        const postService = new PostService(db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER);
        const postController = new PostController(postService);
        const app = express();
        app.use(express.json());
        app.use((req, _res, next) => { req.user = { id: author.id }; next(); });
        app.post("/posts", postController.createNewPost);
        app.get("/posts/:postId", postController.getPostInfo);
        let request;
        ({ server, request } = await listen(app));

        const createRes = await new Promise((resolve, reject) => {
            const payload = JSON.stringify({ title: "single post", tags: [] });
            const req = http.request({
                host: "127.0.0.1",
                port: server.address().port,
                path: "/posts",
                method: "POST",
                headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload), Connection: "close" },
            }, (res) => {
                const chunks = [];
                res.on("data", (c) => chunks.push(c));
                res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) }));
            });
            req.on("error", reject);
            req.end(payload);
        });
        assert.equal(createRes.status, 201);
        const postId = createRes.body.postInfo.id;

        const single = await request(`/posts/${postId}`);
        assert.equal(single.status, 200);
        assert.equal(single.body.postInfo.title, "single post");
        assert.equal(single.body.postInfo.author.username, "single-author");
    } finally {
        if (server) await new Promise((resolve) => server.close(resolve));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
