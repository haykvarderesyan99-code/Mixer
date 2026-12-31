import test from "node:test";
import assert from "node:assert/strict";
import { Sequelize, DataTypes } from "sequelize";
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
import { ChatService } from "../src/chat/chat.service.js";
import { SAFE_USER } from "../lib/attributes.js";

function createDb() {
    const sequelize = new Sequelize({ dialect: "sqlite", storage: ":memory:", logging: false });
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
    return { sequelize, User, Follow, Block, Post, PostReaction, SavedPost, Comment, CommentReaction, Chat, Member, Message, Notification };
}

test("createMessage rejects messages from non-members (IDOR)", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const alice = await db.User.create({ username: "alice", password: "pw" });
        const bob = await db.User.create({ username: "bob", password: "pw" });
        const carol = await db.User.create({ username: "carol", password: "pw" });

        const service = new ChatService(
            db.Chat, db.Member, db.User, db.Message, db.Follow, db.Block, SAFE_USER, db.sequelize
        );

        const chat = await service.getChat(alice.id, bob.id);
        assert.ok(chat, "chat should exist");

        const result = await service.createMessage(chat.id, carol.id, "unauthorized");
        assert.equal(result, null, "non-member message creation must return null");

        const mine = await service.createMessage(chat.id, alice.id, "hello");
        assert.ok(mine, "member message creation should succeed");
        assert.equal(mine.text, "hello");
    } finally {
        await db.sequelize.close();
    }
});

test("getUserMessages rejects non-members (IDOR)", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const alice = await db.User.create({ username: "alice", password: "pw" });
        const bob = await db.User.create({ username: "bob", password: "pw" });
        const carol = await db.User.create({ username: "carol", password: "pw" });

        const service = new ChatService(
            db.Chat, db.Member, db.User, db.Message, db.Follow, db.Block, SAFE_USER, db.sequelize
        );

        const chat = await service.getChat(alice.id, bob.id);
        await service.createMessage(chat.id, alice.id, "secret");

        const result = await service.getUserMessages(chat.id, carol.id);
        assert.equal(result, null, "non-member message read must return null");

        const messages = await service.getUserMessages(chat.id, alice.id);
        assert.ok(messages, "member read should succeed");
        assert.equal(messages.messages.length, 1);
        assert.equal(messages.messages[0].text, "secret");
    } finally {
        await db.sequelize.close();
    }
});

test("getUserMessages supports pagination", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const alice = await db.User.create({ username: "alice", password: "pw" });
        const bob = await db.User.create({ username: "bob", password: "pw" });

        const service = new ChatService(
            db.Chat, db.Member, db.User, db.Message, db.Follow, db.Block, SAFE_USER, db.sequelize
        );

        const chat = await service.getChat(alice.id, bob.id);
        await service.createMessage(chat.id, alice.id, "msg-1");
        await service.createMessage(chat.id, bob.id, "msg-2");
        await service.createMessage(chat.id, alice.id, "msg-3");

        const first = await service.getUserMessages(chat.id, alice.id, { limit: 2, offset: 0 });
        assert.equal(first.messages.length, 2);
        assert.equal(first.total, 3);
        assert.equal(first.limit, 2);
        assert.equal(first.offset, 0);

        const second = await service.getUserMessages(chat.id, alice.id, { limit: 2, offset: 2 });
        assert.equal(second.messages.length, 1);
        assert.equal(second.total, 3);
    } finally {
        await db.sequelize.close();
    }
});

test("getAllChats filters out blocked users", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const alice = await db.User.create({ username: "alice", password: "pw" });
        const bob = await db.User.create({ username: "bob", password: "pw" });
        const carol = await db.User.create({ username: "carol", password: "pw" });

        const service = new ChatService(
            db.Chat, db.Member, db.User, db.Message, db.Follow, db.Block, SAFE_USER, db.sequelize
        );

        const chatBob = await service.getChat(alice.id, bob.id);
        const chatCarol = await service.getChat(alice.id, carol.id);
        await service.createMessage(chatBob.id, alice.id, "hi bob");
        await service.createMessage(chatCarol.id, alice.id, "hi carol");

        await db.Block.create({ blockerId: alice.id, blockedId: bob.id });

        const chats = await service.getAllChats(alice.id);
        const chatIds = chats.map((c) => c.id);
        assert.ok(chatIds.includes(chatCarol.id), "chat with non-blocked user should be visible");
        assert.ok(!chatIds.includes(chatBob.id), "chat with blocked user should be filtered");
    } finally {
        await db.sequelize.close();
    }
});

test("getAllChats returns unread counts", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const alice = await db.User.create({ username: "alice", password: "pw" });
        const bob = await db.User.create({ username: "bob", password: "pw" });

        const service = new ChatService(
            db.Chat, db.Member, db.User, db.Message, db.Follow, db.Block, SAFE_USER, db.sequelize
        );

        const chat = await service.getChat(alice.id, bob.id);
        await service.createMessage(chat.id, bob.id, "unread-1");
        await service.createMessage(chat.id, bob.id, "unread-2");

        const chats = await service.getAllChats(alice.id);
        const found = chats.find((c) => c.id === chat.id);
        assert.ok(found, "chat should be returned");
        assert.equal(found.unreadCount, 2, "both messages should be unread");

        await service.markChatRead(chat.id, alice.id);

        const chatsAgain = await service.getAllChats(alice.id);
        const foundAgain = chatsAgain.find((c) => c.id === chat.id);
        assert.equal(foundAgain.unreadCount, 0, "no unread messages after reading");
    } finally {
        await db.sequelize.close();
    }
});

test("markChatRead returns the updated member", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const alice = await db.User.create({ username: "alice", password: "pw" });
        const bob = await db.User.create({ username: "bob", password: "pw" });

        const service = new ChatService(
            db.Chat, db.Member, db.User, db.Message, db.Follow, db.Block, SAFE_USER, db.sequelize
        );

        const chat = await service.getChat(alice.id, bob.id);
        const result = await service.markChatRead(chat.id, alice.id);
        assert.ok(result, "markChatRead should return the updated member");
    } finally {
        await db.sequelize.close();
    }
});

test("blocked users cannot message each other", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const alice = await db.User.create({ username: "alice", password: "pw" });
        alice.isAccountPrivate = true;
        await alice.save();
        const bob = await db.User.create({ username: "bob", password: "pw" });

        const service = new ChatService(
            db.Chat, db.Member, db.User, db.Message, db.Follow, db.Block, SAFE_USER, db.sequelize
        );

        let allowed = await service.canMessageUser(bob.id, alice.id);
        assert.equal(allowed, false, "non-follower cannot message private user");

        await db.Block.create({ blockerId: alice.id, blockedId: bob.id });
        allowed = await service.canMessageUser(bob.id, alice.id);
        assert.equal(allowed, false, "blocked user cannot message");

        await db.Block.destroy({ where: { blockerId: alice.id, blockedId: bob.id } });
        await db.Block.create({ blockerId: bob.id, blockedId: alice.id });
        allowed = await service.canMessageUser(bob.id, alice.id);
        assert.equal(allowed, false, "reverse block also rejects");
    } finally {
        await db.sequelize.close();
    }
});

test("group chat supports multiple members and membership enforcement", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const alice = await db.User.create({ username: "alice", password: "pw" });
        const bob = await db.User.create({ username: "bob", password: "pw" });
        const carol = await db.User.create({ username: "carol", password: "pw" });

        const service = new ChatService(
            db.Chat, db.Member, db.User, db.Message, db.Follow, db.Block, SAFE_USER, db.sequelize
        );

        // Create a group chat with all three members.
        const chat = await db.Chat.create({});
        await db.Member.bulkCreate([
            { chatId: chat.id, userId: alice.id },
            { chatId: chat.id, userId: bob.id },
            { chatId: chat.id, userId: carol.id },
        ]);

        // Group members can read and write.
        const aliceRead = await service.getUserMessages(chat.id, alice.id);
        assert.ok(aliceRead, "group member read should succeed");
        assert.equal(aliceRead.messages.length, 0);

        const sent = await service.createMessage(chat.id, bob.id, "group message");
        assert.ok(sent, "group member send should succeed");

        const bobRead = await service.getUserMessages(chat.id, bob.id);
        assert.ok(bobRead, "other group member read should succeed");
        assert.equal(bobRead.messages.length, 1);
        assert.equal(bobRead.messages[0].text, "group message");

        // Non-member cannot read or write.
        const dave = await db.User.create({ username: "dave", password: "pw" });
        const nonMemberRead = await service.getUserMessages(chat.id, dave.id);
        assert.equal(nonMemberRead, null, "non-member read must return null");
        const nonMemberWrite = await service.createMessage(chat.id, dave.id, "intrude");
        assert.equal(nonMemberWrite, null, "non-member send must return null");
        const count = await db.Message.count({ where: { chatId: chat.id } });
        assert.equal(count, 1, "rejected non-member send must not persist");
    } finally {
        await db.sequelize.close();
    }
});

test("group chat removes member access immediately on removal", async () => {
    const db = createDb();
    try {
        await db.sequelize.sync();
        const alice = await db.User.create({ username: "alice", password: "pw" });
        const bob = await db.User.create({ username: "bob", password: "pw" });
        const carol = await db.User.create({ username: "carol", password: "pw" });

        const service = new ChatService(
            db.Chat, db.Member, db.User, db.Message, db.Follow, db.Block, SAFE_USER, db.sequelize
        );

        const chat = await db.Chat.create({});
        await db.Member.bulkCreate([
            { chatId: chat.id, userId: alice.id },
            { chatId: chat.id, userId: bob.id },
            { chatId: chat.id, userId: carol.id },
        ]);

        // Remove carol from the group; she must lose access immediately.
        await db.Member.destroy({ where: { chatId: chat.id, userId: carol.id } });

        const carolRead = await service.getUserMessages(chat.id, carol.id);
        assert.equal(carolRead, null, "removed group member read must return null");
        const carolWrite = await service.createMessage(chat.id, carol.id, "still here?");
        assert.equal(carolWrite, null, "removed group member send must return null");

        // Remaining members still have access.
        const bobRead = await service.getUserMessages(chat.id, bob.id);
        assert.ok(bobRead, "remaining group member read should succeed");
    } finally {
        await db.sequelize.close();
    }
});
