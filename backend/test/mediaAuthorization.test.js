import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-media-auth-"));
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

test("media sign: owner can sign own post media", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "", supabase_id: null });
        const post = await db.Post.create({ authorId: owner.id, title: "p", description: "", postImage: "owner-uuid/img.jpg" });
        const service = new PostService(db.User, db.Post, null, null, null, SAFE_USER, db.Follow, null, null);
        const mediaService = { signUrl: async ({ path }) => `https://signed/${path}` };
        const controller = new PostController(service, mediaService);
        const r = res();
        await controller.signPostMedia({ user: { id: owner.id }, supabaseUserId: "owner-uuid", params: { postId: String(post.id) }, headers: {}, query: {} }, r);
        assert.equal(r.statusCode, 200);
        assert.equal(r.body.url, "https://signed/owner-uuid/img.jpg");
        assert.equal(r.body.expiresIn, 600, "default signed URL lifetime is 10 minutes");
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("media sign: approved follower is authorized for the post but cannot sign owner-only storage media", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "" });
        await owner.update({ isAccountPrivate: true });
        const follower = await db.User.create({ username: "follower", password: "" });
        const post = await db.Post.create({ authorId: owner.id, title: "p", description: "", postImage: "owner-uuid/img.jpg" });
        await db.Follow.create({ from: follower.id, to: owner.id, approved: true });
        const service = new PostService(db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER, db.Follow, null, null);
        let signCalls = 0;
        const mediaService = { signUrl: async () => { signCalls += 1; return "https://signed/x"; } };
        const controller = new PostController(service, mediaService);
        const r = res();
        await controller.signPostMedia({ user: { id: follower.id }, supabaseUserId: "follower-uuid", params: { postId: String(post.id) }, headers: {}, query: {} }, r);
        // The follower may read the post, but the private media bucket's SELECT
        // policy is owner-folder only, so cross-user signing must fail closed
        // until a safe access-grant/proxy architecture is approved.
        assert.equal(r.statusCode, 403);
        assert.equal(r.body.code, "media_owner_only");
        assert.equal(signCalls, 0, "must not call storage signing for another user's object");
        // Sanity: the same post is visible to the follower.
        const single = res();
        await controller.getPostInfo({ user: { id: follower.id }, params: { postId: String(post.id) }, query: {} }, single);
        assert.equal(single.statusCode, 200);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("media sign: non-follower of private author is denied (404, no existence disclosure)", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "" });
        await owner.update({ isAccountPrivate: true });
        const outsider = await db.User.create({ username: "outsider", password: "" });
        const post = await db.Post.create({ authorId: owner.id, title: "p", description: "", postImage: "owner-uuid/img.jpg" });
        const service = new PostService(db.User, db.Post, null, null, null, SAFE_USER, db.Follow, null, null);
        const mediaService = { signUrl: async () => "https://signed/x" };
        const controller = new PostController(service, mediaService);
        const r = res();
        await controller.signPostMedia({ user: { id: outsider.id }, supabaseUserId: "outsider-uuid", params: { postId: String(post.id) }, headers: {}, query: {} }, r);
        assert.equal(r.statusCode, 404);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("media sign: blocked viewer is denied (404)", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "" });
        const viewer = await db.User.create({ username: "viewer", password: "" });
        const post = await db.Post.create({ authorId: owner.id, title: "p", description: "", postImage: "owner-uuid/img.jpg" });
        // Simulate block by using a Block model if available; here we inject blockModel via service constructor is null,
        // so instead verify the service-level blocked check is exercised when blockModel present. Use direct service.
        const blockModel = { findAll: async () => [{ blockerId: viewer.id, blockedId: owner.id }] };
        const service = new PostService(db.User, db.Post, null, null, null, SAFE_USER, db.Follow, null, blockModel);
        const mediaService = { signUrl: async () => "https://signed/x" };
        const controller = new PostController(service, mediaService);
        const r = res();
        await controller.signPostMedia({ user: { id: viewer.id }, supabaseUserId: "viewer-uuid", params: { postId: String(post.id) }, headers: {}, query: {} }, r);
        assert.equal(r.statusCode, 404);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("media sign: missing media returns 400", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "" });
        const post = await db.Post.create({ authorId: owner.id, title: "p", description: "" });
        const service = new PostService(db.User, db.Post, null, null, null, SAFE_USER, db.Follow, null, null);
        const mediaService = { signUrl: async () => "https://signed/x" };
        const controller = new PostController(service, mediaService);
        const r = res();
        await controller.signPostMedia({ user: { id: owner.id }, params: { postId: String(post.id) }, headers: {}, query: {} }, r);
        assert.equal(r.statusCode, 400);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("media sign: storage authorization failure fails closed (not 200)", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "" });
        const post = await db.Post.create({ authorId: owner.id, title: "p", description: "", postImage: "owner-uuid/img.jpg" });
        const service = new PostService(db.User, db.Post, null, null, null, SAFE_USER, db.Follow, null, null);
        let signCalls = 0;
        const mediaService = { signUrl: async () => { signCalls += 1; const e = new Error("forbidden"); e.status = 403; throw e; } };
        const controller = new PostController(service, mediaService);
        const r = res();
        await controller.signPostMedia({ user: { id: owner.id }, supabaseUserId: "owner-uuid", params: { postId: String(post.id) }, headers: {}, query: {} }, r);
        assert.equal(signCalls, 1, "owner signing should reach storage before failing");
        assert.notEqual(r.statusCode, 200);
        assert.ok(r.statusCode >= 400);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("media sign: ignores client-supplied path and signs only post.postImage", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "" });
        const post = await db.Post.create({ authorId: owner.id, title: "p", description: "", postImage: "owner-uuid/real.jpg" });
        const service = new PostService(db.User, db.Post, null, null, null, SAFE_USER, db.Follow, null, null);
        let signedPath = null;
        const mediaService = { signUrl: async ({ path }) => { signedPath = path; return "https://signed/x"; } };
        const controller = new PostController(service, mediaService);
        const r = res();
        await controller.signPostMedia({ user: { id: owner.id }, supabaseUserId: "owner-uuid", params: { postId: String(post.id) }, query: { path: "other-uuid/evil.jpg" }, headers: {} }, r);
        assert.equal(r.statusCode, 200);
        assert.equal(signedPath, "owner-uuid/real.jpg", "must sign stored path, not client-supplied path");
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("media sign: expiresIn is clamped to a short lifetime (60s..7d, default 10m)", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "" });
        const post = await db.Post.create({ authorId: owner.id, title: "p", description: "", postImage: "owner-uuid/img.jpg" });
        const service = new PostService(db.User, db.Post, null, null, null, SAFE_USER, db.Follow, null, null);
        const seen = [];
        const mediaService = { signUrl: async ({ expiresIn }) => { seen.push(expiresIn); return "https://signed/x"; } };
        const controller = new PostController(service, mediaService);
        const req = (query) => ({ user: { id: owner.id }, supabaseUserId: "owner-uuid", params: { postId: String(post.id) }, headers: {}, query });
        const r1 = res(); await controller.signPostMedia(req({ expiresIn: "999999" }), r1);
        const r2 = res(); await controller.signPostMedia(req({ expiresIn: "1" }), r2);
        const r3 = res(); await controller.signPostMedia(req({}), r3);
        assert.deepEqual(seen, [60 * 60 * 24 * 7, 60, 600]);
        assert.equal(r1.body.expiresIn, 60 * 60 * 24 * 7);
        assert.equal(r2.body.expiresIn, 60);
        assert.equal(r3.body.expiresIn, 600);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("media sign: privacy lookup failure fails closed (503) and deleted post returns 404", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "" });
        const viewer = await db.User.create({ username: "viewer", password: "" });
        const post = await db.Post.create({ authorId: owner.id, title: "p", description: "", postImage: "owner-uuid/img.jpg" });
        const service = new PostService(db.User, db.Post, null, null, null, SAFE_USER, db.Follow, null, null);
        const originalCheck = service.canViewerAccessPost.bind(service);
        service.canViewerAccessPost = async () => { throw new Error("db unavailable"); };
        const mediaService = { signUrl: async () => "https://signed/x" };
        const controller = new PostController(service, mediaService);
        const err = res();
        await controller.signPostMedia({ user: { id: viewer.id }, supabaseUserId: "viewer-uuid", params: { postId: String(post.id) }, headers: {}, query: {} }, err);
        assert.equal(err.statusCode, 503);
        // Restore and verify a deleted post returns 404.
        service.canViewerAccessPost = originalCheck;
        await post.destroy();
        const gone = res();
        await controller.signPostMedia({ user: { id: owner.id }, supabaseUserId: "owner-uuid", params: { postId: String(post.id) }, headers: {}, query: {} }, gone);
        assert.equal(gone.statusCode, 404);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});