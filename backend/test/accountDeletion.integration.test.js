import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Sequelize, DataTypes, Op } from "sequelize";
import { SAFE_USER } from "../lib/attributes.js";
import UserModel from "../src/auth/auth.model.js";
import FollowModel from "../src/follow/follow.model.js";
import BlockModel from "../src/follow/block.model.js";
import PostModel from "../src/post/post.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import SavedPostModel from "../src/post/saved-post.model.js";
import CommentModel from "../src/comment/comment.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import ChatModel from "../src/chat/chat.model.js";
import MemberModel from "../src/chat/member.model.js";
import MessageModel from "../src/chat/message.model.js";
import NotificationModel from "../src/notification/notification.model.js";
import { AccountService } from "../src/account/account.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { BcryptService } from "../src/account/bcrypt.service.js";
import bcrypt from "bcrypt";

async function createDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-account-delete-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Follow = FollowModel(sequelize, DataTypes);
    const Block = BlockModel(sequelize, DataTypes);
    const Post = PostModel(sequelize, DataTypes);
    const PostReaction = PostReactionModel(sequelize, DataTypes);
    const SavedPost = SavedPostModel(sequelize, DataTypes);
    const Comment = CommentModel(sequelize, DataTypes);
    const CommentReaction = CommentReactionModel(sequelize, DataTypes);
    const Chat = ChatModel(sequelize, DataTypes);
    const Member = MemberModel(sequelize, DataTypes);
    const Message = MessageModel(sequelize, DataTypes);
    const Notification = NotificationModel(sequelize, DataTypes);
    const models = { User, Follow, Block, Post, PostReaction, SavedPost, Comment, CommentReaction, Chat, Member, Message, Notification };
    Object.values(models).forEach((m) => { if (typeof m.associate === "function") m.associate(models); });
    await sequelize.sync();
    return { directory, sequelize, User, Follow, Block, Post, PostReaction, SavedPost, Comment, CommentReaction, Chat, Member, Message, Notification };
}

function buildServices({ User, Follow, Block, Post, Comment, PostReaction, Chat, Member, Message, sequelize }) {
    const bcryptService = new BcryptService(bcrypt);
    const chatService = new ChatService(Chat, Member, User, Message, Follow, SAFE_USER, sequelize);
    const accountService = new AccountService(
        User, Follow, Post, Comment, PostReaction, bcryptService, chatService, sequelize, Op, SAFE_USER, Block
    );
    return { accountService, chatService };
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

test("account deletion soft-deletes user and cascades follows/chats over real SQLite", async () => {
    const db = await createDb();
    try {
        const { User, Follow, Block, Post, Comment, Chat, Member, Message } = db;
        const svc = buildServices(db).accountService;

        const alice = await User.create({ username: "alice", password: "pw", firstName: "Alice", lastName: "A" });
        const bob = await User.create({ username: "bob", password: "pw", firstName: "Bob", lastName: "B" });
        const carol = await User.create({ username: "carol", password: "pw", firstName: "Carol", lastName: "C" });

        await Follow.create({ from: alice.id, to: bob.id, approved: true });
        await Follow.create({ from: bob.id, to: alice.id, approved: true });
        await Block.create({ blockerId: alice.id, blockedId: carol.id });

        const post = await Post.create({ authorId: alice.id, content: "alice post" });
        await Comment.create({ postId: post.id, userId: alice.id, text: "alice comment" });

        const chatAb = await Chat.create({});
        await Member.create({ chatId: chatAb.id, userId: alice.id });
        await Member.create({ chatId: chatAb.id, userId: bob.id });
        await Message.create({ chatId: chatAb.id, userId: alice.id, text: "hi bob" });

        const chatAc = await Chat.create({});
        await Member.create({ chatId: chatAc.id, userId: alice.id });
        await Member.create({ chatId: chatAc.id, userId: carol.id });
        await Message.create({ chatId: chatAc.id, userId: alice.id, text: "hi carol" });

        const result = await svc.deleteUserAccount(alice.id);
        assert.ok(result, "deleteUserAccount should return user info");
        assert.equal(result.username, "alice");

        const deletedAlice = await User.findByPk(alice.id, { paranoid: false });
        assert.ok(deletedAlice.deletedAt, "user.deletedAt must be set");
        assert.equal(await User.findOne({ where: { id: alice.id } }), null, "soft-deleted user must not be visible");

        assert.equal(await Follow.count({ where: { from: alice.id } }), 0, "alice's outgoing follows destroyed");
        assert.equal(await Follow.count({ where: { to: alice.id } }), 0, "alice's incoming follows destroyed");

        const chatAbAfter = await Chat.findByPk(chatAb.id);
        assert.ok(chatAbAfter, "chat with surviving member must be preserved");
        const abMembers = await Member.findAll({ where: { chatId: chatAb.id } });
        assert.ok(abMembers.some((m) => m.userId === bob.id), "bob remains in alice-bob chat");

        const chatAcAfter = await Chat.findByPk(chatAc.id);
        assert.ok(chatAcAfter, "chat with surviving member must be preserved");
        const acMembers = await Member.findAll({ where: { chatId: chatAc.id } });
        assert.ok(acMembers.some((m) => m.userId === carol.id), "carol remains in alice-carol chat");
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("deleteUserAccount returns null for non-existent user", async () => {
    const db = await createDb();
    try {
        const svc = buildServices(db).accountService;
        const result = await svc.deleteUserAccount(999999);
        assert.equal(result, null, "deleting missing user returns null");
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("deleteUserAccount removes chat when both members are deleted", async () => {
    const db = await createDb();
    try {
        const { User, Chat, Member } = db;
        const svc = buildServices(db).accountService;

        const alice = await User.create({ username: "alice", password: "pw" });
        const bob = await User.create({ username: "bob", password: "pw" });

        const chat = await Chat.create({});
        await Member.create({ chatId: chat.id, userId: alice.id });
        await Member.create({ chatId: chat.id, userId: bob.id });

        await svc.deleteUserAccount(alice.id);
        await svc.deleteUserAccount(bob.id);

        assert.equal(await Chat.findByPk(chat.id), null, "chat removed when both members deleted");
        assert.equal(await Member.count({ where: { chatId: chat.id } }), 0, "no members remain");
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("controller deleteAccount: 401 unauth, 404 not found, 200 soft-deletes (no network)", async () => {
    const { AccountController } = await import("../src/account/account.controller.js");

    const ctl = new AccountController({ findUser: async () => ({ id: 1, save: async () => {} }) });
    const r1 = await response();
    await ctl.deleteAccount({}, r1);
    assert.equal(r1.statusCode, 401, "unauthenticated deletion must return 401");

    const ctl2 = new AccountController({ findUser: async () => null });
    const r2 = await response();
    await ctl2.deleteAccount({ user: { id: 5 } }, r2);
    assert.equal(r2.statusCode, 404, "missing user must return 404");

    let saved = false;
    const userObj = { id: 7, username: "zed", deletedAt: null, save: async () => { saved = true; } };
    const ctl3 = new AccountController({ findUser: async () => userObj });
    const r3 = await response();
    await ctl3.deleteAccount({ user: { id: 7 } }, r3);
    assert.equal(r3.statusCode, 200, "successful deletion returns 200");
    assert.ok(saved, "user.save() must be invoked to persist deletedAt");
    assert.ok(userObj.deletedAt instanceof Date, "deletedAt must be set to a Date");
});

test("controller deleteAccount prefers the transactional service path and maps missing user to 404", async () => {
    const { AccountController } = await import("../src/account/account.controller.js");

    const calls = [];
    const ctl = new AccountController({
        deleteUserAccount: async (id) => { calls.push(id); return { username: "zed" }; },
        findUser: async () => { throw new Error("fallback findUser must not be used when deleteUserAccount exists"); },
    });
    const ok = await response();
    await ctl.deleteAccount({ user: { id: 11 } }, ok);
    assert.equal(ok.statusCode, 200, "successful cascade deletion returns 200");
    assert.deepEqual(calls, [11], "deleteUserAccount is called with the authenticated user id");

    const ctlMissing = new AccountController({ deleteUserAccount: async () => null });
    const missing = await response();
    await ctlMissing.deleteAccount({ user: { id: 12 } }, missing);
    assert.equal(missing.statusCode, 404, "missing user maps to 404");
});
