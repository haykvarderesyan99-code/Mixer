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
import { FollowService } from "../src/follow/follow.service.js";
import { FollowController } from "../src/follow/follow.controller.js";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-social-"));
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
    return { directory, sequelize, User, Follow };
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const request = (method, route, tokenUserId) => new Promise((resolve, reject) => {
        const req = http.request({
            host: "127.0.0.1", port, path: route, method,
            headers: tokenUserId ? { "x-test-user": String(tokenUserId) } : {},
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

test("social graph: followers, following, status, unfollow over real SQLite", async () => {
    const db = await createDb();
    try {
        const alice = await db.User.create({ username: "alice", password: "", supabase_id: null });
        const bob = await db.User.create({ username: "bob", password: "", supabase_id: null });
        const carol = await db.User.create({ username: "carol", password: "", supabase_id: null });
        const svc = new FollowService(db.User, db.Follow, SAFE_USER);
        const ctrl = new FollowController(svc);

        const app = express();
        app.use((req, res, next) => {
            const id = Number(req.get("x-test-user"));
            if (!id) return res.status(401).json({ message: "Unauthorized." });
            req.user = { id };
            next();
        });
        app.get("/followers/:id", ctrl.getFollowers);
        app.get("/following/:id", ctrl.getFollowing);
        app.get("/status/:id", ctrl.getStatus);
        app.delete("/:id", ctrl.unfollow);

        const { server, request } = await listen(app);
        try {
            // alice follows bob (approved); carol follows bob (pending)
            await db.Follow.create({ from: alice.id, to: bob.id, approved: true });
            await db.Follow.create({ from: carol.id, to: bob.id, approved: false });

            assert.equal((await request("GET", "/followers/x", alice.id)).status, 400);
            assert.equal((await request("GET", `/followers/${bob.id}`)).status, 401);

            const followers = await request("GET", `/followers/${bob.id}`, alice.id);
            assert.equal(followers.status, 200);
            assert.equal(followers.body.followers.length, 1);
            assert.equal(followers.body.followers[0].sender.username, "alice");

            const following = await request("GET", `/following/${alice.id}`, alice.id);
            assert.equal(following.status, 200);
            assert.equal(following.body.following.length, 1);
            assert.equal(following.body.following[0].receiver.username, "bob");

            const status = await request("GET", `/status/${bob.id}`, alice.id);
            assert.equal(status.body.status, "following");
            const noneStatus = await request("GET", `/status/${alice.id}`, bob.id);
            assert.equal(noneStatus.body.status, "none");

            const unfollow = await request("DELETE", `/${bob.id}`, alice.id);
            assert.equal(unfollow.status, 200);
            assert.equal(await db.Follow.count({ where: { from: alice.id, to: bob.id } }), 0);
            // cannot unfollow twice / non-existent relation -> still 200 idempotent
            assert.equal((await request("DELETE", `/${bob.id}`, alice.id)).status, 200);
            // counts now zero for approved followers
            assert.equal(await svc.getFollowerCount(bob.id), 0);
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
