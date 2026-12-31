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
import NotificationModel from "../src/notification/notification.model.js";
import PostModel from "../src/post/post.model.js";
import CommentModel from "../src/comment/comment.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import SavedPostModel from "../src/post/saved-post.model.js";
import BlockModel from "../src/follow/block.model.js";
import { NotificationService } from "../src/notification/notification.service.js";
import { NotificationController } from "../src/notification/notification.controller.js";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-notif-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Follow = FollowModel(sequelize, DataTypes);
    const Notification = NotificationModel(sequelize, DataTypes);
    const Post = PostModel(sequelize, DataTypes);
    const Comment = CommentModel(sequelize, DataTypes);
    const PostReaction = PostReactionModel(sequelize, DataTypes);
    const CommentReaction = CommentReactionModel(sequelize, DataTypes);
    const SavedPost = SavedPostModel(sequelize, DataTypes);
    const Block = BlockModel(sequelize, DataTypes);
    const models = { User, Follow, Notification, Post, Comment, PostReaction, CommentReaction, SavedPost, Block };
    Object.values(models).forEach((m) => { if (typeof m.associate === "function") m.associate(models); });
    await sequelize.sync();
    return { directory, sequelize, User, Notification };
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address();
    const request = (method, route, userId) => new Promise((resolve, reject) => {
        const req = http.request({ host: "127.0.0.1", port, path: route, method, headers: userId ? { "x-test-user": String(userId) } : {} }, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
                let body = null; const text = Buffer.concat(chunks).toString("utf8");
                try { body = text ? JSON.parse(text) : null; } catch { body = text; }
                resolve({ status: res.statusCode, body });
            });
        });
        req.on("error", reject); req.end();
    });
    return { server, request };
}

test("notifications: ownership, pagination, mark-read, mark-all, dedupe, no self-notify", async () => {
    const db = await createDb();
    try {
        const alice = await db.User.create({ username: "alice", password: "" });
        const bob = await db.User.create({ username: "bob", password: "" });
        const carol = await db.User.create({ username: "carol", password: "" });
        const svc = new NotificationService(db.Notification, db.User, SAFE_USER);
        const ctrl = new NotificationController(svc);
        const app = express();
        app.use((req, res, next) => { const id = Number(req.get("x-test-user")); if (!id) return res.status(401).json({ message: "Unauthorized." }); req.user = { id }; next(); });
        app.get("/", ctrl.list);
        app.get("/unread", ctrl.unreadCount);
        app.patch("/read-all", ctrl.markAllRead);
        app.patch("/:id/read", ctrl.markRead);
        app.delete("/:id", ctrl.remove);
        const { server, request } = await listen(app);
        try {
            // self-notification is never created
            assert.equal(await svc.create({ userId: alice.id, actorId: alice.id, type: "like", entityType: "post", entityId: "1" }), null);
            // dedupe repeatable like event (unread)
            await svc.create({ userId: alice.id, actorId: bob.id, type: "like", entityType: "post", entityId: "10" });
            await svc.create({ userId: alice.id, actorId: bob.id, type: "like", entityType: "post", entityId: "10" });
            assert.equal(await db.Notification.count({ where: { userId: alice.id } }), 1);
            await svc.create({ userId: alice.id, actorId: carol.id, type: "comment", entityType: "post", entityId: "10", text: "nice" });
            await svc.create({ userId: alice.id, actorId: null, type: "system", text: "welcome" });

            assert.equal((await request("GET", "/", alice.id)).status, 200);
            const list = await request("GET", "/?limit=2&offset=0", alice.id);
            assert.equal(list.body.total, 3);
            assert.equal(list.body.notifications.length, 2);
            assert.equal((await request("GET", "/unread", alice.id)).body.unread, 3);
            // carol sees none of alice's notifications
            assert.equal((await request("GET", "/", carol.id)).body.total, 0);

            // Navigation contract: the recipient's list exposes the entity target
            // and actor username the frontend uses to build /post/:id and
            // /profile/:username destinations.
            const all = (await request("GET", "/", alice.id)).body.notifications;
            const commentNotification = all.find((n) => n.type === "comment");
            assert.equal(commentNotification.entityType, "post");
            assert.equal(commentNotification.entityId, "10");
            assert.equal(commentNotification.actor?.username, "carol");
            const systemNotification = all.find((n) => n.type === "system");
            assert.equal(systemNotification.entityType, null);
            assert.equal(systemNotification.actor, null);

            const first = list.body.notifications[0].id;
            // carol cannot mark alice's notification read
            assert.equal((await request("PATCH", `/${first}/read`, carol.id)).status, 404);
            assert.equal((await request("PATCH", `/${first}/read`, alice.id)).status, 200);
            assert.equal((await request("GET", "/unread", alice.id)).body.unread, 2);

            assert.equal((await request("PATCH", "/read-all", alice.id)).body.read, true);
            assert.equal((await request("GET", "/unread", alice.id)).body.unread, 0);
            // invalid id
            assert.equal((await request("PATCH", "/abc/read", alice.id)).status, 400);
            // unauthenticated blocked
            assert.equal((await request("GET", "/")).status, 401);
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
