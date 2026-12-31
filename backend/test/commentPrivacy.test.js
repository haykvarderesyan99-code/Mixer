import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Sequelize, DataTypes } from "sequelize";
import { SAFE_USER } from "../lib/attributes.js";
import UserModel from "../src/auth/auth.model.js";
import FollowModel from "../src/follow/follow.model.js";
import BlockModel from "../src/follow/block.model.js";
import PostModel from "../src/post/post.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import CommentModel from "../src/comment/comment.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import { CommentService } from "../src/comment/comment.service.js";
import { CommentController } from "../src/comment/comment.controller.js";

function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-comment-privacy-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Follow = FollowModel(sequelize, DataTypes);
    const Block = BlockModel(sequelize, DataTypes);
    const Post = PostModel(sequelize, DataTypes);
    const PostReaction = PostReactionModel(sequelize, DataTypes);
    const Comment = CommentModel(sequelize, DataTypes);
    const CommentReaction = CommentReactionModel(sequelize, DataTypes);
    const models = { User, Follow, Block, Post, PostReaction, Comment, CommentReaction };
    Object.values(models).forEach((m) => { if (typeof m.associate === "function") m.associate(models); });
    return { directory, sequelize, User, Follow, Block, Post, Comment, CommentReaction };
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

function makeController(db, { blockModel = db.Block } = {}) {
    const service = new CommentService(
        db.User, db.Comment, db.CommentReaction, SAFE_USER, db.Post, db.Follow, blockModel,
    );
    const controller = new CommentController(service, db.User, SAFE_USER);
    return { service, controller };
}

const makeReq = (userId, params = {}, body = {}) => ({ user: { id: userId }, params, body, headers: {} });

test("comment access: viewer who blocks the author is denied, other users work without SQL errors", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const author = await db.User.create({ username: "author", password: "", supabase_id: null });
        const viewer = await db.User.create({ username: "viewer", password: "" });
        const other = await db.User.create({ username: "other", password: "" });
        const post = await db.Post.create({ authorId: author.id, title: "public post", description: "" });
        // Viewer blocks the author.
        await db.Block.create({ blockerId: viewer.id, blockedId: author.id });

        const { controller } = makeController(db);

        // Blocked viewer: list, add, react all denied consistently (404, no rows written).
        const listBlocked = res();
        await controller.getAllComments(makeReq(viewer.id, { postId: String(post.id) }), listBlocked);
        assert.equal(listBlocked.statusCode, 404);

        const addBlocked = res();
        await controller.addComment(makeReq(viewer.id, { postId: String(post.id) }, { text: "blocked comment" }), addBlocked);
        assert.equal(addBlocked.statusCode, 404);
        assert.equal(await db.Comment.count({ where: { postId: post.id } }), 0);

        // Author (owner) can list their own post's comments.
        const authorComment = await db.Comment.create({ postId: post.id, userId: author.id, text: "author comment" });
        const listAuthor = res();
        await controller.getAllComments(makeReq(author.id, { postId: String(post.id) }), listAuthor);
        assert.equal(listAuthor.statusCode, 200);
        assert.equal(listAuthor.body.comments.length, 1);

        // Blocked viewer cannot react to a comment on the blocked author's post.
        const reactBlocked = res();
        await controller.react(makeReq(viewer.id, { commentId: String(authorComment.id) }), reactBlocked);
        assert.equal(reactBlocked.statusCode, 404);
        assert.equal(await db.CommentReaction.count({ where: { commentId: authorComment.id } }), 0);

        // Unrelated non-author can list/add/react without a SQL error.
        await db.Comment.create({ postId: post.id, userId: other.id, text: "other comment" });
        const listOther = res();
        await controller.getAllComments(makeReq(other.id, { postId: String(post.id) }), listOther);
        assert.equal(listOther.statusCode, 200);
        assert.equal(listOther.body.comments.length, 2);

        const addOther = res();
        await controller.addComment(makeReq(other.id, { postId: String(post.id) }, { text: "hello from other" }), addOther);
        assert.equal(addOther.statusCode, 201);
        assert.equal(await db.Comment.count({ where: { postId: post.id } }), 3);

        const reactOther = res();
        await controller.react(makeReq(other.id, { commentId: String(authorComment.id) }), reactOther);
        assert.equal(reactOther.statusCode, 201);
        assert.equal(await db.CommentReaction.count({ where: { commentId: authorComment.id } }), 1);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("comment access: author who blocks the viewer denies list/add/react", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const author = await db.User.create({ username: "author", password: "", supabase_id: null });
        const viewer = await db.User.create({ username: "viewer", password: "" });
        const post = await db.Post.create({ authorId: author.id, title: "public post", description: "" });
        const comment = await db.Comment.create({ postId: post.id, userId: author.id, text: "author comment" });
        // Author blocks the viewer.
        await db.Block.create({ blockerId: author.id, blockedId: viewer.id });

        const { controller } = makeController(db);

        const list = res();
        await controller.getAllComments(makeReq(viewer.id, { postId: String(post.id) }), list);
        assert.equal(list.statusCode, 404);

        const add = res();
        await controller.addComment(makeReq(viewer.id, { postId: String(post.id) }, { text: "nope" }), add);
        assert.equal(add.statusCode, 404);
        assert.equal(await db.Comment.count({ where: { postId: post.id } }), 1);

        const react = res();
        await controller.react(makeReq(viewer.id, { commentId: String(comment.id) }), react);
        assert.equal(react.statusCode, 404);
        assert.equal(await db.CommentReaction.count(), 0);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("comment access: private-author posts require an approved follow", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const owner = await db.User.create({ username: "owner", password: "", supabase_id: null });
        await owner.update({ isAccountPrivate: true });
        const outsider = await db.User.create({ username: "outsider", password: "" });
        const follower = await db.User.create({ username: "follower", password: "" });
        await db.Follow.create({ from: follower.id, to: owner.id, approved: true });
        await db.Follow.create({ from: outsider.id, to: owner.id, approved: false });
        const post = await db.Post.create({ authorId: owner.id, title: "private post", description: "" });

        const { controller } = makeController(db);

        const denied = res();
        await controller.getAllComments(makeReq(outsider.id, { postId: String(post.id) }), denied);
        assert.equal(denied.statusCode, 404);

        const deniedAdd = res();
        await controller.addComment(makeReq(outsider.id, { postId: String(post.id) }, { text: "pending follow" }), deniedAdd);
        assert.equal(deniedAdd.statusCode, 404);
        assert.equal(await db.Comment.count({ where: { postId: post.id } }), 0);

        const allowed = res();
        await controller.addComment(makeReq(follower.id, { postId: String(post.id) }, { text: "approved follower" }), allowed);
        assert.equal(allowed.statusCode, 201);
        assert.equal(await db.Comment.count({ where: { postId: post.id } }), 1);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("comment access: block lookup failure fails closed with 503", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const author = await db.User.create({ username: "author", password: "", supabase_id: null });
        const viewer = await db.User.create({ username: "viewer", password: "" });
        const post = await db.Post.create({ authorId: author.id, title: "post", description: "" });
        const failingBlockModel = { findAll: async () => { throw new Error("db unavailable"); } };
        const { controller } = makeController(db, { blockModel: failingBlockModel });

        const list = res();
        await controller.getAllComments(makeReq(viewer.id, { postId: String(post.id) }), list);
        assert.equal(list.statusCode, 503);

        const add = res();
        await controller.addComment(makeReq(viewer.id, { postId: String(post.id) }, { text: "hello" }), add);
        assert.equal(add.statusCode, 503);
        assert.equal(await db.Comment.count({ where: { postId: post.id } }), 0);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
