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
import { FollowService } from "../src/follow/follow.service.js";
import { FollowController } from "../src/follow/follow.controller.js";
import PostModel from "../src/post/post.model.js";
import CommentModel from "../src/comment/comment.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import { PostService } from "../src/post/post.service.js";
import { PostController } from "../src/post/post.controller.js";
import likeValidator from "../src/post/validators/like.validator.js";
import deleteCommentValidator from "../src/comment/validators/delete-comment.validator.js";
import { CommentService } from "../src/comment/comment.service.js";
import { CommentController } from "../src/comment/comment.controller.js";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-3b-req-"));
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
    return { directory, sequelize, User, Follow, Post, Comment, PostReaction, CommentReaction };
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

test("follow request accept/decline enforce ownership and grant/deny visibility", async () => {
    const db = await createDb();
    try {
        const alice = await db.User.create({ username: "alice", password: "" });
        const bob = await db.User.create({ username: "bob", password: "" });
        await bob.update({ isAccountPrivate: true });
        const carol = await db.User.create({ username: "carol", password: "" });

        const svc = new FollowService(db.User, db.Follow, SAFE_USER);
        const ctrl = new FollowController(svc);
        const app = express();
        app.use((req, res, next) => {
            const id = Number(req.get("x-test-user"));
            if (!id) return res.status(401).json({ message: "Unauthorized." });
            req.user = { id };
            next();
        });
        app.get("/requests", ctrl.getRequests);
        app.patch("/requests/accept/:id", ctrl.acceptRequest);
        app.patch("/requests/decline/:id", ctrl.declineRequest);
        const { server, request } = await listen(app);
        try {
            const pending = await db.Follow.create({ from: alice.id, to: bob.id, approved: false });

            // Only the recipient (bob) may accept/decline; carol and alice get 403.
            assert.equal((await request("PATCH", `/requests/accept/${pending.id}`, carol.id)).status, 403);
            assert.equal((await request("PATCH", `/requests/accept/${pending.id}`, alice.id)).status, 403);
            assert.equal((await request("PATCH", `/requests/decline/${pending.id}`, carol.id)).status, 403);

            // Bob's pending list contains alice; accepting flips approved=true.
            const list = await request("GET", "/requests", bob.id);
            assert.equal(list.status, 200);
            assert.equal(list.body.requests.length, 1);
            assert.equal(list.body.requests[0].sender.id, alice.id);

            const accept = await request("PATCH", `/requests/accept/${pending.id}`, bob.id);
            assert.equal(accept.status, 200);
            assert.equal((await db.Follow.findByPk(pending.id)).approved, true);
            // Re-accepting is a 400.
            assert.equal((await request("PATCH", `/requests/accept/${pending.id}`, bob.id)).status, 400);

            // Decline removes the request entirely.
            const pending2 = await db.Follow.create({ from: carol.id, to: bob.id, approved: false });
            assert.equal((await request("PATCH", `/requests/decline/${pending2.id}`, bob.id)).status, 200);
            assert.equal(await db.Follow.findByPk(pending2.id), null);

            assert.equal((await request("PATCH", "/requests/accept/999999", bob.id)).status, 404);
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("likes are persistent, toggle without duplicates, and are authorization-scoped", async () => {
    const db = await createDb();
    try {
        const alice = await db.User.create({ username: "alice", password: "" });
        const bob = await db.User.create({ username: "bob", password: "" });
        const post = await db.Post.create({ authorId: alice.id, title: "like me", description: "" });

        const postService = new PostService(db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER, db.Follow);
        const postController = new PostController(postService);
        const app = express();
        app.use((req, res, next) => {
            const id = Number(req.get("x-test-user"));
            if (!id) return res.status(401).json({ message: "Unauthorized." });
            req.user = { id };
            next();
        });
        app.post("/:postId/likes", (req, res, next) => likeValidator(postService, req, res, next), postController.like);
        app.get("/:postId/likes", postController.getAllLikes);
        const { server, request } = await listen(app);
        try {
            assert.equal((await request("POST", `/${post.id}/likes`)).status, 401);

            const first = await request("POST", `/${post.id}/likes`, bob.id);
            assert.equal(first.status, 200);
            assert.equal(first.body.reactionStatus, true);
            assert.equal(await db.PostReaction.count({ where: { postId: post.id, userId: bob.id } }), 1);

            const listed = await request("GET", `/${post.id}/likes`, alice.id);
            assert.equal(listed.status, 200);
            assert.equal(listed.body.reactions.length, 1);

            // Second call toggles the like off (no duplicate rows).
            const second = await request("POST", `/${post.id}/likes`, bob.id);
            assert.equal(second.status, 200);
            assert.equal(second.body.reactionStatus, false);
            assert.equal(await db.PostReaction.count({ where: { postId: post.id, userId: bob.id } }), 0);

            // Third call toggles it back on; other users get their own row.
            await request("POST", `/${post.id}/likes`, bob.id);
            await request("POST", `/${post.id}/likes`, alice.id);
            assert.equal(await db.PostReaction.count({ where: { postId: post.id } }), 2);
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("comment deletion enforces owner identity over HTTP", async () => {
    const db = await createDb();
    try {
        const alice = await db.User.create({ username: "alice", password: "" });
        const bob = await db.User.create({ username: "bob", password: "" });
        const post = await db.Post.create({ authorId: alice.id, title: "p", description: "" });
        const comment = await db.Comment.create({ postId: post.id, userId: bob.id, text: "hi" });

        const commentService = new CommentService(db.User, db.Comment, db.CommentReaction, SAFE_USER, db.Post);
        const commentController = new CommentController(commentService, db.User, SAFE_USER);
        const app = express();
        app.use((req, res, next) => {
            const id = Number(req.get("x-test-user"));
            if (!id) return res.status(401).json({ message: "Unauthorized." });
            req.user = { id };
            next();
        });
        app.delete("/comments/:commentId", (req, res, next) => deleteCommentValidator(commentService, req, res, next), commentController.deleteComment);
        const { server, request } = await listen(app);
        try {
            // alice (not owner) cannot delete bob's comment.
            assert.equal((await request("DELETE", `/comments/${comment.id}`, alice.id)).status, 403);
            assert.ok(await db.Comment.findByPk(comment.id));
            // bob (owner) deletes it.
            assert.equal((await request("DELETE", `/comments/${comment.id}`, bob.id)).status, 200);
            assert.equal(await db.Comment.findByPk(comment.id), null);
            // Missing comment -> 404.
            assert.equal((await request("DELETE", "/comments/999999", bob.id)).status, 404);
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
