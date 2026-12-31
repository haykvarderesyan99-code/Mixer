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
import acceptRequestValidator from "../src/follow/validators/accept-request.validator.js";
import declineRequestValidator from "../src/follow/validators/decline-request.validator.js";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-follow-request-chain-"));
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
    const request = (method, route, userId) => new Promise((resolve, reject) => {
        const req = http.request({
            host: "127.0.0.1", port, path: route, method,
            headers: userId ? { "x-test-user": String(userId) } : {},
        }, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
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

/**
 * Mounts the REAL follow-request route chain: validators + controller, exactly
 * as follow.router.js does. The direct-controller test in
 * followRequestsAndLikes.test.js bypasses the validators, which hid a defect
 * where the validators mutated the row before the controller re-validated it.
 */
function buildApp(db, notificationService = null) {
    const svc = new FollowService(db.User, db.Follow, SAFE_USER);
    const ctrl = new FollowController(svc, notificationService);
    const app = express();
    app.use((req, res, next) => {
        const id = Number(req.get("x-test-user"));
        if (!id) return res.status(401).json({ message: "Unauthorized." });
        req.user = { id };
        next();
    });
    app.get("/requests", ctrl.getRequests);
    app.patch("/requests/accept/:id", (req, res, next) => acceptRequestValidator(svc, req, res, next), ctrl.acceptRequest);
    app.patch("/requests/decline/:id", (req, res, next) => declineRequestValidator(svc, req, res, next), ctrl.declineRequest);
    return app;
}

test("follow request accept/decline works through the real validator + controller chain", async () => {
    const db = await createDb();
    try {
        const alice = await db.User.create({ username: "alice", password: "" });
        const bob = await db.User.create({ username: "bob", password: "" });
        const carol = await db.User.create({ username: "carol", password: "" });
        await bob.update({ isAccountPrivate: true });

        const notifications = [];
        const notificationService = {
            create: async (payload) => { notifications.push(payload); return payload; },
        };
        const { server, request } = await listen(buildApp(db, notificationService));
        try {
            const pending = await db.Follow.create({ from: alice.id, to: bob.id, approved: false });

            // Only the recipient (bob) may accept/decline.
            assert.equal((await request("PATCH", `/requests/accept/${pending.id}`, carol.id)).status, 403);
            assert.equal((await request("PATCH", `/requests/accept/${pending.id}`, alice.id)).status, 403);
            assert.equal((await request("PATCH", `/requests/decline/${pending.id}`, carol.id)).status, 403);

            const list = await request("GET", "/requests", bob.id);
            assert.equal(list.status, 200);
            assert.equal(list.body.requests.length, 1);
            assert.equal(list.body.requests[0].sender.id, alice.id);

            // Accepting must succeed (was previously 400 because the validator
            // already flipped approved before the controller re-checked it).
            const accept = await request("PATCH", `/requests/accept/${pending.id}`, bob.id);
            assert.equal(accept.status, 200);
            assert.equal((await db.Follow.findByPk(pending.id)).approved, true);
            // The requester is notified that the request was accepted.
            assert.equal(notifications.length, 1);
            assert.equal(notifications[0].userId, alice.id);
            assert.equal(notifications[0].actorId, bob.id);
            assert.equal(notifications[0].type, "follow_accepted");
            // Re-accepting is a 400.
            assert.equal((await request("PATCH", `/requests/accept/${pending.id}`, bob.id)).status, 400);

            // Declining must succeed and remove the request (was previously 404
            // because the validator destroyed it before the controller looked it up).
            const pending2 = await db.Follow.create({ from: carol.id, to: bob.id, approved: false });
            const decline = await request("PATCH", `/requests/decline/${pending2.id}`, bob.id);
            assert.equal(decline.status, 200);
            assert.equal(await db.Follow.findByPk(pending2.id), null);

            // Missing request stays 404.
            assert.equal((await request("PATCH", "/requests/accept/999999", bob.id)).status, 404);
            assert.equal((await request("PATCH", "/requests/decline/999999", bob.id)).status, 404);
        } finally {
            server.closeAllConnections?.();
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
