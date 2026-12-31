import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sqlite3 from "sqlite3";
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
import LessonProgressModel from "../src/academy/academy.model.js";
import { AIConversation, AIConversationMessage } from "../src/ai/ai-conversation.model.js";

import { runStartupMigrations, STARTUP_MIGRATIONS } from "../migrations/run-startup-migrations.js";
import { applyParentCommentIdMigration } from "../migrations/run-parent-comment-id-migration.js";

const INDEX_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../index.js");

function tempDir() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-sqlite-migrations-"));
    return { directory, dbPath: path.join(directory, "database.sqlite") };
}

function rawAll(dbPath, sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(dbPath, (openError) => {
            if (openError) return reject(openError);
            db.all(sql, params, (error, rows) => {
                db.close(() => (error ? reject(error) : resolve(rows)));
            });
        });
    });
}

function rawRun(dbPath, sql) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(dbPath, (openError) => {
            if (openError) return reject(openError);
            db.exec(sql, (error) => {
                db.close(() => (error ? reject(error) : resolve()));
            });
        });
    });
}

async function columnNames(dbPath, table) {
    const rows = await rawAll(dbPath, `pragma table_info("${table}")`);
    return rows.map((row) => row.name);
}

async function userIndexNames(dbPath) {
    const rows = await rawAll(
        dbPath,
        "select name from sqlite_master where type='index' and sql is not null",
    );
    return rows.map((row) => row.name);
}

/** Build the same fresh schema `config/database/index.js` + `sequelize.sync()` produces. */
async function createFreshModelsDatabase(dbPath) {
    const sequelize = new Sequelize({ dialect: "sqlite", storage: dbPath, logging: false });
    const models = {};
    models.User = UserModel(sequelize, DataTypes);
    models.Follow = FollowModel(sequelize, DataTypes);
    models.Block = BlockModel(sequelize, DataTypes);
    models.Post = PostModel(sequelize, DataTypes);
    models.PostReaction = PostReactionModel(sequelize, DataTypes);
    models.SavedPost = SavedPostModel(sequelize, DataTypes);
    models.Comment = CommentModel(sequelize, DataTypes);
    models.CommentReaction = CommentReactionModel(sequelize, DataTypes);
    models.Chat = ChatModel(sequelize, DataTypes);
    models.Member = MemberModel(sequelize, DataTypes);
    models.Message = MessageModel(sequelize, DataTypes);
    models.Notification = NotificationModel(sequelize, DataTypes);
    models.AIConversation = AIConversation(sequelize, DataTypes);
    models.AIConversationMessage = AIConversationMessage(sequelize, DataTypes);
    models.LessonProgress = LessonProgressModel(sequelize, DataTypes);
    Object.values(models).forEach((model) => {
        if (model && typeof model.associate === "function") model.associate(models);
    });
    await sequelize.sync();
    return { sequelize, models };
}

const EXPECTED_INDEXES = [
    "users_supabase_id_idx",
    "saved_posts_user_post_unique",
    "saved_posts_user_created_idx",
    "blocks_blocker_blocked_unique",
    "blocks_blocked_idx",
    "notifications_user_created_idx",
    "notifications_user_read_idx",
    "posts_author_created_idx",
    "follows_from_to_idx",
    "follows_to_approved_idx",
    "members_chat_user_idx",
    "messages_chat_created_idx",
    "comments_post_idx",
    "post_reactions_post_user_idx",
];

test("startup migration list is ordered, wired into backend startup, and covers older schema", () => {
    const names = STARTUP_MIGRATIONS.map((migration) => migration.name);
    for (const required of [
        "saved-posts",
        "post-image-url",
        "supabase-identity",
        "parent-comment-id",
        "blocks",
        "notifications",
        "feed-index",
        "query-index",
        "user-preferences",
    ]) {
        assert.ok(names.includes(required), `missing startup migration: ${required}`);
    }
    const source = fs.readFileSync(INDEX_FILE, "utf8");
    assert.match(source, /import \{ runStartupMigrations \} from "\.\/migrations\/run-startup-migrations\.js";/);
    assert.match(source, /await runStartupMigrations\(sqliteDbPath\);/);
    // The old per-migration calls (one of which referenced an unimported
    // function and crashed startup) must be gone.
    assert.doesNotMatch(source, /await applySavedPostsMigration\(/);
    assert.doesNotMatch(source, /await applyUserPreferencesMigration\(/);
});

test("fresh database: sync + startup migrations produce every expected column and index", async () => {
    const { directory, dbPath } = tempDir();
    let sequelize;
    try {
        ({ sequelize } = await createFreshModelsDatabase(dbPath));
        await runStartupMigrations(dbPath);

        assert.ok((await columnNames(dbPath, "Users")).includes("supabase_id"));
        assert.ok((await columnNames(dbPath, "Users")).includes("preferences"));
        assert.ok((await columnNames(dbPath, "Posts")).includes("postImageUrl"));
        assert.ok((await columnNames(dbPath, "Comments")).includes("parentCommentId"));

        const indexes = await userIndexNames(dbPath);
        for (const index of EXPECTED_INDEXES) {
            assert.ok(indexes.includes(index), `missing index after startup migrations: ${index}`);
        }
    } finally {
        if (sequelize) await sequelize.close();
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("legacy database upgrade: startup migrations add columns/indexes and preserve existing rows", async () => {
    const { directory, dbPath } = tempDir();
    try {
        // Representative older schema: no supabase_id, no preferences, no
        // postImageUrl, no parentCommentId, no SavedPosts/Blocks/Notifications.
        await rawRun(dbPath, `
            create table Users (
                id integer primary key autoincrement,
                firstName varchar(255),
          lastName varchar(255),
                username varchar(255) not null unique,
                password varchar(255) not null,
          isAccountPrivate boolean default 0,
                otp varchar(255),
          isOtpExpired boolean default 0,
                otpCreatedAt datetime,
          isSigninAllowed boolean default 1,
                avatar varchar(255),
          bio varchar(255),
                theme varchar(255) default 'system',
                createdAt datetime not null,
                updatedAt datetime not null,
                deletedAt datetime
            );
            create table Posts (
                id integer primary key autoincrement,
                title varchar(255),
                description varchar(255),
                authorId integer,
                postImage varchar(255),
          tags varchar(5000),
          location varchar(255),
                createdAt datetime not null,
                updatedAt datetime not null
            );
            create table Comments (
                id integer primary key autoincrement,
                text varchar(255),
                userId integer,
                postId integer,
                createdAt datetime not null,
         updatedAt datetime not null
            );
            create table Follows ("from" integer, "to" integer, approved boolean);
            create table Members (chatId integer, userId integer);
            create table Messages (id integer primary key autoincrement, chatId integer, userId integer, text varchar(255), createdAt datetime);
            create table PostReactions (id integer primary key autoincrement, postId integer, userId integer);
            insert into Users (username, password, createdAt, updatedAt) values ('legacy_alice', 'hash', '2025-01-01', '2025-01-01');
            insert into Posts (title, description, authorId, createdAt, updatedAt) values ('Legacy post', 'kept', 1, '2025-01-02', '2025-01-02');
            insert into Comments (text, userId, postId, createdAt, updatedAt) values ('Legacy comment', 1, 1, '2025-01-03', '2025-01-03');
        `);

        await runStartupMigrations(dbPath);

        const users = await rawAll(dbPath, "select username, password, supabase_id, preferences from Users");
        assert.equal(users.length, 1);
        assert.equal(users[0].username, "legacy_alice");
        assert.equal(users[0].password, "hash", "existing user data must be preserved");
        assert.equal(users[0].supabase_id, null);
        assert.equal(users[0].preferences, null);

        const posts = await rawAll(dbPath, "select title, postImageUrl from Posts");
        assert.equal(posts[0].title, "Legacy post");
        assert.equal(posts[0].postImageUrl, null);

        const comments = await rawAll(dbPath, "select text, parentCommentId from Comments");
        assert.equal(comments[0].text, "Legacy comment");
        assert.equal(comments[0].parentCommentId, null);

        const indexes = await userIndexNames(dbPath);
        for (const index of EXPECTED_INDEXES) {
            assert.ok(indexes.includes(index), `missing index after legacy upgrade: ${index}`);
        }
        const tables = await rawAll(dbPath, "select name from sqlite_master where type='table'");
        const tableNames = tables.map((row) => row.name);
        for (const table of ["SavedPosts", "Blocks", "Notifications"]) {
            assert.ok(tableNames.includes(table), `missing table after legacy upgrade: ${table}`);
        }

        // The application models can now query the migrated legacy database.
        const sequelize = new Sequelize({ dialect: "sqlite", storage: dbPath, logging: false });
        try {
            const User = UserModel(sequelize, DataTypes);
            const Post = PostModel(sequelize, DataTypes);
            const Comment = CommentModel(sequelize, DataTypes);
            User.hasMany(Post, { foreignKey: "authorId", as: "posts" });
            User.hasMany(Comment, { foreignKey: "userId", as: "comments" });
            const user = await User.findOne({ where: { username: "legacy_alice" } });
            assert.ok(user, "legacy user row readable through the model");
            const topLevel = await Comment.findAll({ where: { parentCommentId: null } });
            assert.equal(topLevel.length, 1);
            assert.equal(topLevel[0].text, "Legacy comment");
            const postsPage = await Post.findAll({ where: { authorId: user.id } });
            assert.equal(postsPage[0].title, "Legacy post");
        } finally {
            await sequelize.close();
        }
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("startup migrations are idempotent: a second run leaves the schema unchanged", async () => {
    const { directory, dbPath } = tempDir();
    let sequelize;
    try {
        ({ sequelize } = await createFreshModelsDatabase(dbPath));
        await runStartupMigrations(dbPath);
        const firstIndexes = await userIndexNames(dbPath);
        await runStartupMigrations(dbPath);
        await runStartupMigrations(dbPath);
        const secondIndexes = await userIndexNames(dbPath);
        assert.deepEqual(secondIndexes.sort(), firstIndexes.sort());
    } finally {
        if (sequelize) await sequelize.close();
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("a migration failure makes startup fail closed and a retry completes the schema", async () => {
    const { directory, dbPath } = tempDir();
    try {
        await rawRun(dbPath, `
            create table Users (id integer primary key autoincrement, username varchar(255));
            create table Posts (id integer primary key autoincrement, title varchar(255), authorId integer, createdAt datetime);
            create table Comments (id integer primary key autoincrement, text varchar(255), postId integer);
        `);

        // query-index needs Follows/Members/Messages/PostReactions, which do not
        // exist in this partially provisioned database.
        await assert.rejects(() => runStartupMigrations(dbPath));

        // Migrations that ran before the failure are still in place and no
        // data was lost, so a retry can complete the remaining work.
        assert.ok((await columnNames(dbPath, "Users")).includes("supabase_id"));
        assert.ok((await columnNames(dbPath, "Posts")).includes("postImageUrl"));
        assert.ok((await columnNames(dbPath, "Comments")).includes("parentCommentId"));

        await rawRun(dbPath, `
            create table Follows ("from" integer, "to" integer, approved boolean);
            create table Members (chatId integer, userId integer);
            create table Messages (id integer primary key autoincrement, chatId integer, createdAt datetime);
            create table PostReactions (id integer primary key autoincrement, postId integer, userId integer);
        `);
        await runStartupMigrations(dbPath);

        const indexes = await userIndexNames(dbPath);
        for (const index of ["follows_from_to_idx", "members_chat_user_idx", "messages_chat_created_idx", "post_reactions_post_user_idx"]) {
            assert.ok(indexes.includes(index), `missing index after recovery: ${index}`);
        }
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("concurrent startup: parallel migration runs on the same database all succeed", async () => {
    const { directory, dbPath } = tempDir();
    let sequelize;
    try {
        ({ sequelize } = await createFreshModelsDatabase(dbPath));
        await Promise.all([
            runStartupMigrations(dbPath),
            runStartupMigrations(dbPath),
            runStartupMigrations(dbPath),
        ]);
        const indexes = await userIndexNames(dbPath);
        for (const index of EXPECTED_INDEXES) {
            assert.ok(indexes.includes(index), `missing index after concurrent startup: ${index}`);
        }
        assert.ok((await columnNames(dbPath, "Users")).includes("supabase_id"));
    } finally {
        if (sequelize) await sequelize.close();
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("parent-comment migration: rejects missing table, adds once, then reports already present", async () => {
    const { directory, dbPath } = tempDir();
    try {
        await rawRun(dbPath, `create table Placeholder (id integer);`);
        await assert.rejects(
            () => applyParentCommentIdMigration(dbPath),
            /Comments table does not exist/,
        );

        await rawRun(dbPath, `create table Comments (id integer primary key autoincrement, text text);`);
        const first = await applyParentCommentIdMigration(dbPath);
        assert.match(first, /added/);
        const second = await applyParentCommentIdMigration(dbPath);
        assert.match(second, /already present/);
        const columns = await rawAll(dbPath, "pragma table_info(Comments)");
        assert.equal(columns.filter((column) => column.name === "parentCommentId").length, 1);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("foreign keys are declared on migrated tables and enforced by Sequelize connections", async () => {
    const { directory, dbPath } = tempDir();
    let sequelize;
    let models;
    try {
        ({ sequelize, models } = await createFreshModelsDatabase(dbPath));
        await runStartupMigrations(dbPath);
        const savedPostFks = await rawAll(dbPath, "pragma foreign_key_list(SavedPosts)");
        const referenced = savedPostFks.map((fk) => fk.table);
        assert.ok(referenced.includes("Users"));
        assert.ok(referenced.includes("Posts"));
        const notificationFks = await rawAll(dbPath, "pragma foreign_key_list(Notifications)");
        assert.ok(notificationFks.map((fk) => fk.table).includes("Users"));

        const [pragma] = await sequelize.query("pragma foreign_keys");
        assert.equal(pragma[0].foreign_keys, 1, "Sequelize must enable SQLite foreign key enforcement");

        const user = await models.User.create({ username: "fk_user", password: "hash" });
        await assert.rejects(
            () => models.SavedPost.create({ userId: user.id, postId: 999999 }),
            /FOREIGN KEY/i,
        );
    } finally {
        if (sequelize) await sequelize.close();
        fs.rmSync(directory, { recursive: true, force: true });
    }
});
