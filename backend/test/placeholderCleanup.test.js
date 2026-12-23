import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sqlite3 from "sqlite3";
import { cleanupOrphanedPlaceholders } from "../migrations/cleanup-orphaned-placeholders.js";

const SCHEMA = [
    "create table Users (id integer primary key autoincrement, username varchar(255) not null unique, password varchar(255) not null, supabase_id varchar(255), deletedAt datetime, createdAt datetime not null, updatedAt datetime not null);",
    "create table Posts (id integer primary key autoincrement, authorId integer);",
    "create table Comments (id integer primary key autoincrement, userId integer);",
    "create table PostReactions (id integer primary key autoincrement, userId integer);",
    "create table CommentReactions (id integer primary key autoincrement, userId integer);",
    "create table Follows (id integer primary key autoincrement, \"from\" integer, \"to\" integer);",
    "create table Members (id integer primary key autoincrement, userId integer);",
    "create table Messages (id integer primary key autoincrement, userId integer);",
];

function execSql(databasePath, sql) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(databasePath, (openError) => {
            if (openError) return reject(openError);
            db.exec(sql, (execError) => db.close((closeError) => {
                if (execError) return reject(execError);
                if (closeError) return reject(closeError);
                resolve();
            }));
        });
    });
}

function querySql(databasePath, sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(databasePath, (openError) => {
            if (openError) return reject(openError);
            db.all(sql, params, (queryError, rows) => db.close((closeError) => {
                if (queryError) return reject(queryError);
                if (closeError) return reject(closeError);
                resolve(rows);
            }));
        });
    });
}

async function createFixture() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-placeholder-"));
    const databasePath = path.join(directory, "database.sqlite");
    await execSql(databasePath, SCHEMA.join("\n") + "\n" + [
        "insert into Users(id, username, password, supabase_id, createdAt, updatedAt) values (1, 'legacy_user', 'bcrypt-hash', null, datetime('now'), datetime('now'));",
        "insert into Users(id, username, password, supabase_id, createdAt, updatedAt) values (2, 'supabase_orphan000001', '', null, datetime('now'), datetime('now'));",
        "insert into Users(id, username, password, supabase_id, createdAt, updatedAt) values (3, 'supabase_hasposts00001', '', null, datetime('now'), datetime('now'));",
        "insert into Users(id, username, password, supabase_id, createdAt, updatedAt) values (4, 'supabase_mapped000001', '', '10000000-0000-4000-8000-000000000001', datetime('now'), datetime('now'));",
        "insert into Users(id, username, password, supabase_id, createdAt, updatedAt) values (5, 'empty_but_not_placeholder', '', null, datetime('now'), datetime('now'));",
        "insert into Posts(authorId) values (3);",
    ].join("\n"));
    return { directory, databasePath };
}

test("placeholder cleanup is dry-run by default and deletes only dataless placeholders with --apply", async () => {
    const { directory, databasePath } = await createFixture();
    try {
        const dryRun = await cleanupOrphanedPlaceholders({
            databasePath,
            apply: false,
            log: () => {},
        });
        assert.equal(dryRun.candidates, 2);
        assert.deepEqual(dryRun.deletable.map((row) => row.id), [2]);
        assert.deepEqual(dryRun.skipped.map((row) => row.id), [3]);

        // Dry run changed nothing.
        const afterDry = await querySql(databasePath, "select id from Users order by id");
        assert.deepEqual(afterDry.map((row) => row.id), [1, 2, 3, 4, 5]);

        const applied = await cleanupOrphanedPlaceholders({
            databasePath,
            apply: true,
            log: () => {},
        });
        assert.deepEqual(applied.deletable.map((row) => row.id), [2]);

        const remaining = await querySql(databasePath, "select id from Users order by id");
        assert.deepEqual(remaining.map((row) => row.id), [1, 3, 4, 5]);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});
