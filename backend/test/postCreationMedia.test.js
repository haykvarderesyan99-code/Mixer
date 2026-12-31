import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { Sequelize, DataTypes } from "sequelize";
import { SAFE_USER } from "../lib/attributes.js";
import UserModel from "../src/auth/auth.model.js";
import FollowModel from "../src/follow/follow.model.js";
import PostModel from "../src/post/post.model.js";
import CommentModel from "../src/comment/comment.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import { PostService } from "../src/post/post.service.js";
import { PostController } from "../src/post/post.controller.js";

function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-post-media-"));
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
    return { directory, sequelize, User, Follow, Post, Comment, PostReaction, CommentReaction };
}

function res() {
    const response = {
        statusCode: 200,
        body: null,
        status(code) { response.statusCode = code; return response; },
        send(body) { response.body = body; return response; },
    };
    return response;
}

function makeService(db) {
    return new PostService(
        db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction,
        SAFE_USER, db.Follow, null, null,
    );
}

const imageFile = { path: "/tmp/not-read-by-mock.jpg", mimetype: "image/jpeg", size: 1024, originalname: "photo.jpg" };

test("createNewPost with image returns plain post fields, durable path, ephemeral URL and never persists the URL", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "", supabase_id: null });
        const service = makeService(db);
        const uploads = [];
        const mediaService = {
            async upload(input) {
                uploads.push(input);
                return { filename: "owner-uuid/abc.jpg", url: "https://signed.example/ephemeral?token=t", path: "owner-uuid/abc.jpg" };
            },
            async deleteObject() { throw new Error("should not be called"); },
        };
        const controller = new PostController(service, mediaService);
        const r = res();
        await controller.createNewPost({
            user: { id: owner.id },
            supabaseUserId: "owner-uuid",
            headers: { authorization: "Bearer test-token" },
            body: { title: "with image", description: "d", tags: [] },
            file: imageFile,
        }, r);

        assert.equal(r.statusCode, 201);
        // Regression (H-2): the response must contain the actual post columns,
        // not an empty spread of the Sequelize instance.
        assert.ok(Number.isInteger(r.body.postInfo.id), "postInfo.id must be present");
        assert.equal(r.body.postInfo.title, "with image");
        assert.equal(r.body.postInfo.authorId, owner.id);
        assert.equal(r.body.postInfo.postImage, "owner-uuid/abc.jpg");
        assert.equal(r.body.postInfo.postImageUrl, "https://signed.example/ephemeral?token=t");
        assert.equal(uploads.length, 1);
        assert.equal(uploads[0].userId, "owner-uuid");
        assert.equal(uploads[0].userToken, "test-token");

        // The database stores only the durable path; the signed URL is never persisted.
        const stored = await db.Post.findByPk(r.body.postInfo.id);
        assert.equal(stored.postImage, "owner-uuid/abc.jpg");
        assert.equal(stored.postImageUrl, null);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("createNewPost removes the uploaded object when the database write fails", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "", supabase_id: null });
        const service = makeService(db);
        service.createPost = async () => { throw new Error("db write failed"); };
        const deletions = [];
        const mediaService = {
            async upload() { return { filename: "owner-uuid/cleanup.jpg", url: "https://signed.example/ephemeral" }; },
            async deleteObject(input) { deletions.push(input); },
        };
        const controller = new PostController(service, mediaService);
        const r = res();
        await assert.rejects(
            controller.createNewPost({
                user: { id: owner.id },
                supabaseUserId: "owner-uuid",
                headers: { authorization: "Bearer test-token" },
                body: { title: "will fail", tags: [] },
                file: imageFile,
            }, r),
            /db write failed/,
        );
        assert.equal(deletions.length, 1, "orphaned upload must be cleaned up");
        assert.equal(deletions[0].path, "owner-uuid/cleanup.jpg");
        assert.equal(deletions[0].userId, "owner-uuid");
        assert.equal(deletions[0].userToken, "test-token");
        assert.equal(await db.Post.count(), 0);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("deletePost removes media with owner identity and reports storage outcome honestly", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "", supabase_id: null });
        const other = await db.User.create({ username: "other", password: "" });
        const service = makeService(db);

        const withMedia = await db.Post.create({ authorId: owner.id, title: "a", description: "", postImage: "owner-uuid/a.jpg" });
        const deletions = [];
        const okMedia = {
            async deleteObject(input) { deletions.push(input); return { deleted: true }; },
        };
        const controller = new PostController(service, okMedia);

        // Non-owner cannot delete the post or its media.
        const forbidden = res();
        await controller.deletePost({ user: { id: other.id }, supabaseUserId: "other-uuid", headers: {}, params: { postId: String(withMedia.id) } }, forbidden);
        assert.equal(forbidden.statusCode, 403);
        assert.equal(deletions.length, 0);
        assert.ok(await db.Post.findByPk(withMedia.id));

        const ok = res();
        await controller.deletePost({ user: { id: owner.id }, supabaseUserId: "owner-uuid", headers: { authorization: "Bearer tok" }, params: { postId: String(withMedia.id) } }, ok);
        assert.equal(ok.statusCode, 200);
        assert.equal(ok.body.mediaDeleted, true);
        assert.equal(deletions.length, 1);
        assert.equal(deletions[0].path, "owner-uuid/a.jpg");
        assert.equal(deletions[0].userId, "owner-uuid");
        assert.equal(await db.Post.findByPk(withMedia.id), null);

        // Storage deletion failure: the post still deletes, but the response
        // must not claim the media was removed.
        const failingPost = await db.Post.create({ authorId: owner.id, title: "b", description: "", postImage: "owner-uuid/b.jpg" });
        const failingMedia = {
            async deleteObject() { const e = new Error("storage unavailable"); e.status = 502; throw e; },
        };
        const failingController = new PostController(service, failingMedia);
        const failed = res();
        await failingController.deletePost({ user: { id: owner.id }, supabaseUserId: "owner-uuid", headers: {}, params: { postId: String(failingPost.id) } }, failed);
        assert.equal(failed.statusCode, 200);
        assert.equal(failed.body.mediaDeleted, false);
        assert.equal(await db.Post.findByPk(failingPost.id), null);

        // Post without media: mediaDeleted is null (nothing to delete).
        const textPost = await db.Post.create({ authorId: owner.id, title: "c", description: "" });
        const textOnly = res();
        await controller.deletePost({ user: { id: owner.id }, supabaseUserId: "owner-uuid", headers: {}, params: { postId: String(textPost.id) } }, textOnly);
        assert.equal(textOnly.statusCode, 200);
        assert.equal(textOnly.body.mediaDeleted, null);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("POST /posts over HTTP returns 201 with postInfo.id, title and image path/ephemeral URL", async () => {
    const db = createDb();
    let server;
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "", supabase_id: null });
        const service = makeService(db);
        const mediaService = {
            async upload() { return { filename: "owner-uuid/http.jpg", url: "https://signed.example/ephemeral" }; },
            async deleteObject() { },
        };
        const controller = new PostController(service, mediaService);
        const app = express();
        app.use(express.json());
        app.post("/posts", (req, _res, next) => {
            req.user = { id: owner.id };
            req.supabaseUserId = "owner-uuid";
            if (req.body.withImage) req.file = imageFile;
            next();
        }, controller.createNewPost);
        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
        const { port } = server.address();
        const post = (payload) => new Promise((resolve, reject) => {
            const body = JSON.stringify(payload);
            const req = http.request({
                host: "127.0.0.1", port, path: "/posts", method: "POST",
                headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
            }, (res) => {
                const chunks = [];
                res.on("data", (chunk) => chunks.push(chunk));
                res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
            });
            req.on("error", reject);
            req.end(body);
        });

        const text = await post({ title: "http text", tags: [] });
        assert.equal(text.status, 201);
        assert.ok(Number.isInteger(text.body.postInfo.id), "postInfo.id must be present");
        assert.equal(text.body.postInfo.title, "http text");
        assert.equal(text.body.postInfo.postImage, null);
        assert.equal(text.body.postInfo.postImageUrl, null);

        const withImage = await post({ title: "http image", tags: ["tag1"], withImage: true });
        assert.equal(withImage.status, 201);
        assert.ok(Number.isInteger(withImage.body.postInfo.id));
        assert.equal(withImage.body.postInfo.title, "http image");
        assert.equal(withImage.body.postInfo.postImage, "owner-uuid/http.jpg");
        assert.equal(withImage.body.postInfo.postImageUrl, "https://signed.example/ephemeral");
        assert.deepEqual(withImage.body.postInfo.tags, ["tag1"]);

        // Persisted row stores the path only, never the signed URL.
        const stored = await db.Post.findByPk(withImage.body.postInfo.id);
        assert.equal(stored.postImage, "owner-uuid/http.jpg");
        assert.equal(stored.postImageUrl, null);
    } finally {
        if (server) await new Promise((resolve) => server.close(resolve));
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
