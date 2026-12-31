import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Sequelize, DataTypes, Op } from "sequelize";
import { SAFE_USER } from "../lib/attributes.js";
import UserModel from "../src/auth/auth.model.js";
import FollowModel from "../src/follow/follow.model.js";
import PostModel from "../src/post/post.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import CommentModel from "../src/comment/comment.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import LessonProgressModel from "../src/academy/academy.model.js";
import { AcademyService } from "../src/academy/academy.service.js";
import { AcademyController } from "../src/academy/academy.controller.js";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-academy-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Follow = FollowModel(sequelize, DataTypes);
    const Post = PostModel(sequelize, DataTypes);
    const PostReaction = PostReactionModel(sequelize, DataTypes);
    const Comment = CommentModel(sequelize, DataTypes);
    const CommentReaction = CommentReactionModel(sequelize, DataTypes);
    const LessonProgress = LessonProgressModel(sequelize, DataTypes);
    const models = { User, Follow, Post, PostReaction, Comment, CommentReaction, LessonProgress };
    Object.values(models).forEach((m) => { if (typeof m.associate === "function") m.associate(models); });
    await sequelize.sync();
    return { directory, sequelize, User, LessonProgress };
}

async function response() {
    return {
        statusCode: 200,
        body: undefined,
        status(code) { this.statusCode = code; return this; },
        send(body) { this.body = body; return this; },
        json(body) { this.body = body; return this; },
    };
}

test("academy: set, get, list, complete, and user-scoped progress over real SQLite", async () => {
    const db = await createDb();
    try {
        const { User, LessonProgress } = db;
        const service = new AcademyService(LessonProgress, User, SAFE_USER);
        const controller = new AcademyController(service);

        const alice = await User.create({ username: "alice", password: "pw" });
        const bob = await User.create({ username: "bob", password: "pw" });

        // No progress yet.
        assert.equal(await service.getProgress(alice.id, "intro"), null, "no progress initially");

        // Set progress (create).
        const created = await service.setProgress(alice.id, "intro", 42);
        assert.equal(created.progress, 42);
        assert.equal(created.completed, false);
        assert.equal(created.completedAt, null);

        // Get progress returns it.
        const got = await service.getProgress(alice.id, "intro");
        assert.equal(got.progress, 42);

        // Update progress (upsert).
        const updated = await service.setProgress(alice.id, "intro", 75);
        assert.equal(updated.progress, 75);
        assert.equal(await LessonProgress.count({ where: { userId: alice.id, lessonId: "intro" } }), 1, "no duplicate rows");

        // Clamp out-of-range values.
        await service.setProgress(alice.id, "intro", 150);
        assert.equal((await service.getProgress(alice.id, "intro")).progress, 100, "clamped to 100");
        await service.setProgress(alice.id, "intro", -10);
        assert.equal((await service.getProgress(alice.id, "intro")).progress, 0, "clamped to 0");

        // Mark complete.
        await service.markComplete(alice.id, "intro");
        const completed = await service.getProgress(alice.id, "intro");
        assert.equal(completed.progress, 100);
        assert.equal(completed.completed, true);
        assert.ok(completed.completedAt instanceof Date, "completedAt set on completion");

        // List progress for alice includes intro.
        const aliceProgress = await service.listProgress(alice.id);
        assert.equal(aliceProgress.length, 1);
        assert.equal(aliceProgress[0].lessonId, "intro");

        // User-scoped: bob sees nothing.
        assert.equal(await service.getProgress(bob.id, "intro"), null, "bob cannot see alice's progress");
        assert.equal((await service.listProgress(bob.id)).length, 0, "bob's list is empty");

        // Controller handlers.
        const res = await response();
        await controller.setProgress({ user: { id: alice.id }, params: { lessonId: "basics" }, body: { progress: 30 } }, res);
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.progress.progress, 30);

        const res2 = await response();
        await controller.markComplete({ user: { id: alice.id }, params: { lessonId: "basics" } }, res2);
        assert.equal(res2.statusCode, 200);
        assert.equal(res2.body.completed, true);

        const res3 = await response();
        await controller.getProgress({ user: { id: alice.id }, params: { lessonId: "basics" } }, res3);
        assert.equal(res3.statusCode, 200);
        assert.equal(res3.body.progress.progress, 100);

        const res4 = await response();
        await controller.listProgress({ user: { id: alice.id } }, res4);
        assert.equal(res4.statusCode, 200);
        assert.equal(res4.body.progress.length, 2, "alice has intro + basics");

        const resBad = await response();
        await controller.setProgress({ user: { id: alice.id }, params: { lessonId: "x" }, body: {} }, resBad);
        assert.equal(resBad.statusCode, 400, "missing progress returns 400");
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
