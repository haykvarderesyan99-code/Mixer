import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sqlite3 from "sqlite3";
import { applyQueryIndexMigration } from "../migrations/run-query-index-migration.js";

function query(dbPath, sql) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(dbPath, (e) => {
            if (e) return reject(e);
            db.all(sql, (err, rows) => db.close(() => (err ? reject(err) : resolve(rows))));
        });
    });
}

const EXPECTED_INDEXES = [
    "follows_from_to_idx",
    "follows_to_approved_idx",
    "members_chat_user_idx",
    "messages_chat_created_idx",
    "comments_post_idx",
    "post_reactions_post_user_idx",
];

test("query index migration creates all indexes and is idempotent", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-queryidx-"));
    const dbPath = path.join(dir, "database.sqlite");
    try {
        await query(dbPath, "create table Follows (id integer primary key, \"from\" integer, \"to\" integer, approved boolean);");
        await query(dbPath, "create table Members (id integer primary key, chatId integer, userId integer);");
        await query(dbPath, "create table Messages (id integer primary key, chatId integer, createdAt datetime);");
        await query(dbPath, "create table Comments (id integer primary key, postId integer);");
        await query(dbPath, "create table PostReactions (id integer primary key, postId integer, userId integer);");
        await query(dbPath, "insert into Follows(\"from\", \"to\", approved) values (1, 2, 1);");

        const first = await applyQueryIndexMigration(dbPath);
        assert.equal(first, EXPECTED_INDEXES.length);
        await applyQueryIndexMigration(dbPath); // idempotent re-run

        const indexes = await query(dbPath, "select name from sqlite_master where type='index'");
        const names = new Set(indexes.map((i) => i.name));
        for (const expected of EXPECTED_INDEXES) {
            assert.ok(names.has(expected), `missing index ${expected}`);
        }
        const rows = await query(dbPath, "select count(*) as c from Follows");
        assert.equal(rows[0].c, 1, "existing rows must be preserved");
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
