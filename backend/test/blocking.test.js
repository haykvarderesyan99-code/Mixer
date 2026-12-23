import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import express from "express";
import { Sequelize, DataTypes, Op } from "sequelize";
import { SAFE_USER } from "../lib/attributes.js";
import UserModel from "../src/auth/auth.model.js";
import FollowModel from "../src/follow/follow.model.js";
import BlockModel from "../src/follow/block.model.js";
import PostModel from "../src/post/post.model.js";
import CommentModel from "../src/comment/comment.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import SavedPostModel from "../src/post/saved-post.model.js";
import { BlockService } from "../src/follow/block.service.js";
import { BlockController } from "../src/follow/block.controller.js";
import { FollowService } from "../src/follow/follow.service.js";
import { PostService } from "../src/post/post.service.js";
import { PostController } from "../src/post/post.controller.js";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-block-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Follow = FollowModel(sequelize, DataTypes);
    const Block = BlockModel(sequelize, DataTypes);
    const Post = PostModel(sequelize, DataTypes);
    const Comment = CommentModel(sequelize, DataTypes);
    const PostReaction = PostReactionModel(sequelize, DataTypes);
    const CommentReaction = CommentReactionModel(sequelize, DataTypes);
    const SavedPost = SavedPostModel(sequelize, DataTypes);
    const models = { User, Follow, Block, Post, Comment, PostReaction, CommentReaction, SavedPost };
    Object.values(models).forEach((m) => { if (typeof m.associate === "function") m.associate(models); });
    await sequelize.sync();
    return { directory, sequelize, User, Follow, Block, Post, Comment, PostReaction, CommentReaction, SavedPost };
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const request = (method, route, userId) => new Promise((resolve, reject) => {
        const req = http.request({
            host: "127.0.0.1", port, path: route, method,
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

test("blocking: mutual restrictions on profile/feed/follow, idempotent, unblock", async () => {
    const db = await createDb();
    try {
        const alice = await db.User.create({ username: "alice", password: "" });
        const bob = await db.User.create({ username: "bob", password: "" });
        const carol = await db.User.create({ username: "carol", password: "" });
        await db.Post.create({ authorId: alice.id, title: "alice post", description: "" });
        await db.Post.create({ authorId: bob.id, title: "bob post", description: "" });
        await db.Post.create({ authorId: carol.id, title: "carol post", description: "" });

        // Existing follow relationships both ways + pending request.
        await db.Follow.create({ from: alice.id, to: bob.id, approved: true });
        await db.Follow.create({ from: bob.id, to: alice.id, approved: false });

        const blockService = new BlockService(db.Block, db.Follow, db.User, SAFE_USER);
        const blockController = new BlockController(blockService, db.User);
        const postService = new PostService(db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER, db.Follow, db.SavedPost, db.Block);
        const postController = new PostController(postService);
        const followService = new FollowService(db.User, db.Follow, SAFE_USER, db.Block);

        const app = express();
        app.use((req, res, next) => {
            const id = Number(req.get("x-test-user"));
            if (!id) return res.status(401).json({ message: "Unauthorized." });
            req.user = { id };
            next();
        });
        app.get("/blocks", blockController.getBlocked);
        app.post("/blocks/:id", blockController.block);
        app.delete("/blocks/:id", blockController.unblock);
        app.get("/posts", postController.getFeed);
        app.get("/posts/saved", postController.getSavedPosts);
        app.post("/:postId/save", postController.savePost);

        const { server, request } = await listen(app);
        try {
            assert.equal((await request("POST", `/blocks/${bob.id}`)).status, 401, "unauthenticated blocked");
            assert.equal((await request("POST", `/blocks/${alice.id}`, alice.id)).status, 400, "cannot block self");
            assert.equal((await request("POST", "/blocks/999999", alice.id)).status, 404, "missing target");
            assert.equal((await request("POST", "/blocks/abc", alice.id)).status, 400, "invalid id");

            // Alice blocks Bob (idempotent duplicate)
            assert.equal((await request("POST", `/blocks/${bob.id}`, alice.id)).status, 200);
            assert.equal((await request("POST", `/blocks/${bob.id}`, alice.id)).status, 200);
            assert.equal(await db.Block.count({ where: { blockerId: alice.id, blockedId: bob.id } }), 1);

            // Incompatible follow relationships in both directions removed.
            assert.equal(await db.Follow.count({ where: { from: alice.id, to: bob.id } }), 0);
            assert.equal(await db.Follow.count({ where: { from: bob.id, to: alice.id } }), 0);

            // Mutual block check is symmetric.
            assert.equal(await blockService.isBlockedEitherWay(alice.id, bob.id), true);
            assert.equal(await blockService.isBlockedEitherWay(bob.id, alice.id), true);
            assert.equal(await followService.isBlockedEitherWay(bob.id, alice.id), true);

            // Feed exclusion both directions: neither sees the other's post; carol unaffected.
            const aliceFeed = await request("GET", "/posts?limit=50&offset=0", alice.id);
            const aliceTitles = aliceFeed.body.posts.map((p) => p.title);
            assert.ok(!aliceTitles.includes("bob post"), "alice must not see blocked bob's post");
            assert.ok(aliceTitles.includes("carol post"));
            const bobFeed = await request("GET", "/posts?limit=50&offset=0", bob.id);
            const bobTitles = bobFeed.body.posts.map((p) => p.title);
            assert.ok(!bobTitles.includes("alice post"), "bob must not see alice who blocked him");

            // Blocked user cannot save the blocker's post (visibility denied).
            const alicePost = await db.Post.findOne({ where: { authorId: alice.id } });
            assert.equal((await request("POST", `/${alicePost.id}/save`, bob.id)).status, 403);
            // But alice (blocker) can still access her own post
            assert.equal((await request("POST", `/${alicePost.id}/save`, alice.id)).status, 200);

            // List blocked users: only the blocker sees their own block list.
            const aliceBlocks = await request("GET", "/blocks", alice.id);
            assert.equal(aliceBlocks.body.blocked.length, 1);
            assert.equal(aliceBlocks.body.blocked[0].blockedId, bob.id);
            const bobBlocks = await request("GET", "/blocks", bob.id);
            assert.equal(bobBlocks.body.blocked.length, 0, "blocked user cannot manipulate or see blocker's list");

            // Carol can still follow alice (unrelated).
            await db.Follow.create({ from: carol.id, to: alice.id, approved: true });
            assert.equal(await followService.getFollowStatus(carol.id, alice.id), "following");

            // Unblock restores visibility, but does NOT recreate removed follows.
            assert.equal((await request("DELETE", `/blocks/${bob.id}`, alice.id)).status, 200);
            assert.equal((await request("DELETE", `/blocks/${bob.id}`, alice.id)).status, 200, "idempotent unblock");
            assert.equal(await blockService.isBlockedEitherWay(alice.id, bob.id), false);
            assert.equal(await db.Follow.count({ where: { from: alice.id, to: bob.id } }), 0, "unblock must not recreate follow");
            const bobFeedAfter = await request("GET", "/posts?limit=50&offset=0", bob.id);
            assert.ok(bobFeedAfter.body.posts.map((p) => p.title).includes("alice post"), "visibility restored after unblock");
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
