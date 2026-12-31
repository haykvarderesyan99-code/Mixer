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
import SavedPostModel from "../src/post/saved-post.model.js";
import { PostService } from "../src/post/post.service.js";
import { PostController } from "../src/post/post.controller.js";

function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-post-privacy-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Follow = FollowModel(sequelize, DataTypes);
    const Post = PostModel(sequelize, DataTypes);
    const Comment = CommentModel(sequelize, DataTypes);
    const PostReaction = PostReactionModel(sequelize, DataTypes);
    const CommentReaction = CommentReactionModel(sequelize, DataTypes);
    const SavedPost = SavedPostModel(sequelize, DataTypes);
    const models = { User, Follow, Post, Comment, PostReaction, CommentReaction, SavedPost };
    Object.values(models).forEach((m) => { if (typeof m.associate === "function") m.associate(models); });
    return { directory, sequelize, User, Follow, Post, Comment, PostReaction, CommentReaction, SavedPost };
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

function harness(db) {
    const service = new PostService(
        db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER,
        db.Follow, db.SavedPost, null,
    );
    const controller = new PostController(service);
    const makeReq = (userId, params = {}, query = {}) => ({ user: { id: userId }, params, query, headers: {} });
    return { service, controller, makeReq };
}

test("default feed hides private-author posts from non-followers and includes own posts", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const alice = await db.User.create({ username: "alice", password: "", supabase_id: null });
        const bob = await db.User.create({ username: "bob", password: "" });
        await bob.update({ isAccountPrivate: true });
        const carol = await db.User.create({ username: "carol", password: "" });
        await db.Post.create({ authorId: alice.id, title: "alice own", description: "" });
        await db.Post.create({ authorId: bob.id, title: "bob private", description: "" });
        await db.Post.create({ authorId: carol.id, title: "carol public", description: "" });
        await db.Follow.create({ from: alice.id, to: bob.id, approved: true });

        const { service, controller, makeReq } = harness(db);
        const response = res();
        await controller.getFeed(makeReq(carol.id), response);
        assert.equal(response.statusCode, 200);
        const titles = response.body.posts.map((p) => p.title);
        assert.ok(!titles.includes("bob private"), "non-follower must not see private post");
        assert.ok(titles.includes("carol public"));
        assert.ok(titles.includes("alice own"));
        assert.equal(response.body.total, 2);

        // Following scope still exposes the approved follower's private post.
        const following = res();
        await controller.getFeed({ ...makeReq(alice.id), query: { scope: "following" } }, following);
        assert.equal(following.statusCode, 200);
        assert.ok(following.body.posts.some((p) => p.title === "bob private"));
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("single-post retrieval returns 404 for private posts the viewer cannot access", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "", supabase_id: null });
        const outsider = await db.User.create({ username: "outsider", password: "" });
        const post = await db.Post.create({ authorId: owner.id, title: "secret", description: "" });
        await owner.update({ isAccountPrivate: true });

        const { controller, makeReq } = harness(db);
        const denied = res();
        await controller.getPostInfo(makeReq(outsider.id, { postId: String(post.id) }), denied);
        assert.equal(denied.statusCode, 404);

        const allowed = res();
        await controller.getPostInfo(makeReq(owner.id, { postId: String(post.id) }), allowed);
        assert.equal(allowed.statusCode, 200);
        assert.equal(allowed.body.postInfo.title, "secret");
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("likes enforce visibility and do not leak reactions on private posts", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "", supabase_id: null });
        const outsider = await db.User.create({ username: "outsider", password: "" });
        const post = await db.Post.create({ authorId: owner.id, title: "secret", description: "" });
        await owner.update({ isAccountPrivate: true });

        const { controller, makeReq } = harness(db);
        const denied = res();
        await controller.like(makeReq(outsider.id, { postId: String(post.id) }), denied);
        assert.equal(denied.statusCode, 403);
        assert.equal(await db.PostReaction.count({ where: { postId: post.id } }), 0);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("saved posts are persisted, duplicate-safe, and filtered by visibility", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const alice = await db.User.create({ username: "alice", password: "", supabase_id: null });
        const bob = await db.User.create({ username: "bob", password: "" });
        await bob.update({ isAccountPrivate: true });
        const carol = await db.User.create({ username: "carol", password: "" });
        const bobPost = await db.Post.create({ authorId: bob.id, title: "bob private", description: "" });
        const carolPost = await db.Post.create({ authorId: carol.id, title: "carol public", description: "" });

        const { service, controller, makeReq } = harness(db);

        // Saving a private post the viewer cannot access is rejected.
        const saveDenied = res();
        await controller.savePost(makeReq(carol.id, { postId: String(bobPost.id) }), saveDenied);
        assert.equal(saveDenied.statusCode, 403);
        assert.equal(await service.findSavedPost(carol.id, bobPost.id), null);

        // Duplicate save is idempotent and both are listed for the owner.
        const saveA = res();
        await controller.savePost(makeReq(carol.id, { postId: String(carolPost.id) }), saveA);
        assert.equal(saveA.statusCode, 200);
        const saveB = res();
        await controller.savePost(makeReq(carol.id, { postId: String(carolPost.id) }), saveB);
        assert.equal(saveB.statusCode, 200);
        assert.equal(await db.SavedPost.count({ where: { userId: carol.id } }), 1);

        // Owner sees it; non-follower cannot see it in the saved list.
        const ownerList = res();
        await controller.getSavedPosts(makeReq(carol.id), ownerList);
        assert.equal(ownerList.statusCode, 200);
        assert.equal(ownerList.body.total, 1);
        assert.equal(ownerList.body.posts[0].title, "carol public");

        const outsiderList = res();
        await controller.getSavedPosts(makeReq(bob.id), outsiderList);
        assert.equal(outsiderList.statusCode, 200);
        assert.equal(outsiderList.body.total, 0);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("media sign and feed fail closed with 503 when block lookups fail", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const author = await db.User.create({ username: "author", password: "", supabase_id: null });
        const viewer = await db.User.create({ username: "viewer", password: "" });
        const post = await db.Post.create({ authorId: author.id, title: "post", description: "", postImage: "author-uuid/x.png" });

        const failingBlock = { findAll: async () => { throw new Error("db unavailable"); } };
        const service = new PostService(
            db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER, db.Follow, db.SavedPost, failingBlock,
        );
        const controller = new PostController(service, { signUrl: async () => "https://signed/x" });
        const makeReq = (userId, params = {}) => ({ user: { id: userId }, params, query: {}, headers: {}, supabaseUserId: "viewer-uuid" });

        const single = res();
        await controller.getPostInfo(makeReq(viewer.id, { postId: String(post.id) }), single);
        assert.equal(single.statusCode, 503);

        const media = res();
        await controller.signPostMedia(makeReq(viewer.id, { postId: String(post.id) }), media);
        assert.equal(media.statusCode, 503);
        assert.equal(media.body.url, undefined);

        const feed = res();
        await controller.getFeed(makeReq(viewer.id), feed);
        assert.equal(feed.statusCode, 503);
        assert.equal(feed.body.posts, undefined);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("getAllLikes enforces post visibility and fails closed when lookups fail", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "", supabase_id: null });
        const outsider = await db.User.create({ username: "outsider", password: "" });
        const follower = await db.User.create({ username: "follower", password: "" });
        await owner.update({ isAccountPrivate: true });
        await db.Follow.create({ from: follower.id, to: owner.id, approved: true });
        const post = await db.Post.create({ authorId: owner.id, title: "secret", description: "" });
        await db.PostReaction.create({ postId: post.id, userId: owner.id });

        const { controller, makeReq } = harness(db);

        // Non-follower receives the same 404 as a missing post: no reaction or
        // liker identity leaks for a private post.
        const denied = res();
        await controller.getAllLikes(makeReq(outsider.id, { postId: String(post.id) }), denied);
        assert.equal(denied.statusCode, 404);
        assert.equal(denied.body.reactions, undefined);

        const allowed = res();
        await controller.getAllLikes(makeReq(follower.id, { postId: String(post.id) }), allowed);
        assert.equal(allowed.statusCode, 200);
        assert.equal(allowed.body.reactions.length, 1);

        const own = res();
        await controller.getAllLikes(makeReq(owner.id, { postId: String(post.id) }), own);
        assert.equal(own.statusCode, 200);
        assert.equal(own.body.reactions.length, 1);

        const missing = res();
        await controller.getAllLikes(makeReq(owner.id, { postId: "999999" }), missing);
        assert.equal(missing.statusCode, 404);

        // Block lookup failure: delete privacy cannot be verified -> fail closed.
        const failingService = new PostService(
            db.User, db.Post, db.Comment, db.PostReaction, db.CommentReaction, SAFE_USER,
            db.Follow, db.SavedPost,
            { findAll: async () => { throw new Error("db unavailable"); } },
        );
        const failingController = new PostController(failingService);
        const failedLikes = res();
        await failingController.getAllLikes(makeReq(follower.id, { postId: String(post.id) }), failedLikes);
        assert.equal(failedLikes.statusCode, 503);
        assert.equal(failedLikes.body.reactions, undefined);

        const failedInfo = res();
        await failingController.getPostInfo(makeReq(follower.id, { postId: String(post.id) }), failedInfo);
        assert.equal(failedInfo.statusCode, 503);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});