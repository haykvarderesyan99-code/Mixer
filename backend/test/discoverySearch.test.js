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
import { PostService } from "../src/post/post.service.js";
import { PostController } from "../src/post/post.controller.js";
import { AccountService } from "../src/account/account.service.js";
import { AccountController } from "../src/account/account.controller.js";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-discovery-"));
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
    return { directory, sequelize, User, Follow, Block, Post };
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
    const postService = new PostService(
        db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER, db.Follow, null, db.Block,
    );
    const postController = new PostController(postService);
    const accountService = new AccountService(
        db.User, db.Follow, db.Post, db.Comment, db.PostReaction, null, null, db.sequelize, Sequelize.Op, SAFE_USER, db.Block,
    );
    const accountController = new AccountController(accountService);
    const app = express();
    app.use((req, res, next) => {
        const id = Number(req.get("x-test-user"));
        if (!id) return res.status(401).json({ message: "Unauthorized." });
        req.user = { id };
        next();
    });
    app.get("/posts/search/:query", postController.searchPosts);
    app.get("/account/search/:text", accountController.searchUsers);
    return app;
}

test("post search: privacy filter runs before pagination so accessible posts are not hidden", async () => {
    const db = await createDb();
    try {
        const viewer = await db.User.create({ username: "viewer", password: "" });
        const privateAuthor = await db.User.create({ username: "privateauthor", password: "", isAccountPrivate: true });
        const publicAuthor = await db.User.create({ username: "publicauthor", password: "" });

        // Newer private posts would consume a DB-level LIMIT page.
        for (let i = 0; i < 5; i += 1) {
            await db.Post.create({ authorId: privateAuthor.id, title: `needle private ${i}`, description: "" });
        }
        await db.Post.create({ authorId: publicAuthor.id, title: "needle public", description: "" });

        const { server, request } = await listen(buildApp(db));
        try {
            const res = await request("/posts/search/needle?limit=1&offset=0", viewer.id);
            assert.equal(res.status, 200);
            assert.equal(res.body.posts.length, 1);
            assert.equal(res.body.posts[0].title, "needle public");
            assert.equal(res.body.total, 1, "total must count only visible posts");
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("post search: approved follower sees private posts, blocked author is excluded", async () => {
    const db = await createDb();
    try {
        const viewer = await db.User.create({ username: "viewer", password: "" });
        const privateAuthor = await db.User.create({ username: "privateauthor", password: "", isAccountPrivate: true });
        const blockedAuthor = await db.User.create({ username: "blockedauthor", password: "" });
        await db.Follow.create({ from: viewer.id, to: privateAuthor.id, approved: true });
        await db.Block.create({ blockerId: blockedAuthor.id, blockedId: viewer.id });
        await db.Post.create({ authorId: privateAuthor.id, title: "needle private", description: "" });
        await db.Post.create({ authorId: blockedAuthor.id, title: "needle blocked", description: "" });

        const { server, request } = await listen(buildApp(db));
        try {
            const res = await request("/posts/search/needle", viewer.id);
            assert.equal(res.status, 200);
            const titles = res.body.posts.map((p) => p.title);
            assert.deepEqual(titles, ["needle private"]);
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("post search: matches hashtags and strips wildcard characters", async () => {
    const db = await createDb();
    try {
        const viewer = await db.User.create({ username: "viewer", password: "" });
        const author = await db.User.create({ username: "author", password: "" });
        await db.Post.create({ authorId: author.id, title: "sunset", description: "", tags: ["photography", "travel"] });
        await db.Post.create({ authorId: author.id, title: "unrelated", description: "", tags: ["cooking"] });

        const { server, request } = await listen(buildApp(db));
        try {
            const tagRes = await request("/posts/search/%23photography", viewer.id);
            assert.equal(tagRes.status, 200);
            assert.deepEqual(tagRes.body.posts.map((p) => p.title), ["sunset"]);

            const wildcardRes = await request("/posts/search/%25", viewer.id);
            assert.equal(wildcardRes.status, 200);
            assert.equal(wildcardRes.body.posts.length, 0, "wildcard-only query must not match everything");
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("user search: matches username and display name, excludes self and blocked users", async () => {
    const db = await createDb();
    try {
        const viewer = await db.User.create({ username: "alice", firstName: "Alice", lastName: "Smith", password: "" });
        const byUsername = await db.User.create({ username: "alicefan", firstName: "Bob", lastName: "Jones", password: "" });
        const byDisplayName = await db.User.create({ username: "someone", firstName: "Alice", lastName: "Cooper", password: "" });
        const blocked = await db.User.create({ username: "aliceblocked", firstName: "Alice", lastName: "Blocked", password: "" });
        await db.Block.create({ blockerId: viewer.id, blockedId: blocked.id });

        const { server, request } = await listen(buildApp(db));
        try {
            const res = await request("/account/search/alice", viewer.id);
            assert.equal(res.status, 200);
            const usernames = res.body.users.map((u) => u.username).sort();
            assert.deepEqual(usernames, ["alicefan", "someone"]);
            assert.equal(res.body.total, 2);
            assert.ok(!usernames.includes("alice"), "viewer must not appear in own search results");
            assert.ok(!usernames.includes("aliceblocked"), "blocked users must be excluded");
            assert.ok(byUsername.id && byDisplayName.id);
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("user search: paginates with exact total and rejects empty queries", async () => {
    const db = await createDb();
    try {
        const viewer = await db.User.create({ username: "viewer", password: "" });
        for (let i = 0; i < 5; i += 1) {
            await db.User.create({ username: `match${i}`, firstName: "Match", lastName: "User", password: "" });
        }

        const { server, request } = await listen(buildApp(db));
        try {
            const page1 = await request("/account/search/match?limit=2&offset=0", viewer.id);
            assert.equal(page1.status, 200);
            assert.equal(page1.body.users.length, 2);
            assert.equal(page1.body.total, 5);

            const page2 = await request("/account/search/match?limit=2&offset=2", viewer.id);
            assert.equal(page2.body.users.length, 2);
            assert.equal(page2.body.total, 5);
            assert.notEqual(page1.body.users[0].id, page2.body.users[0].id);

            const empty = await request("/account/search/%20", viewer.id);
            assert.equal(empty.status, 200);
            assert.equal(empty.body.users.length, 0);
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
