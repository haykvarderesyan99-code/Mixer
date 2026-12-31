import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sqlite3 from "sqlite3";
import { applySavedPostsMigration } from "../migrations/run-saved-posts-migration.js";
import { applyPostImageUrlMigration } from "../migrations/run-post-image-url-migration.js";

function tmpDb() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-migration-"));
    return { directory, dbPath: path.join(directory, "database.sqlite") };
}

async function runMigration(fn, dbPath) {
    return await new Promise((resolve, reject) => {
        fn(dbPath).then(resolve).catch(reject);
    });
}

test("saved posts migration is additive and idempotent on a fresh database", async () => {
    const { directory, dbPath } = tmpDb();
    try {
        await runMigration(applySavedPostsMigration, dbPath);
        // Re-run must not fail or duplicate.
        await runMigration(applySavedPostsMigration, dbPath);
        const db = new sqlite3.Database(dbPath);
        try {
            const tables = await new Promise((res, rej) => {
                db.all("SELECT name FROM sqlite_master WHERE type='table' AND name='SavedPosts'", (err, rows) => err ? rej(err) : res(rows));
            });
            assert.equal(tables.length, 1, "SavedPosts table should exist");
            const indexes = await new Promise((res, rej) => {
                db.all("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='SavedPosts'", (err, rows) => err ? rej(err) : res(rows));
            });
            assert.ok(indexes.some((i) => i.name === "saved_posts_user_post_unique"));
        } finally {
            db.close(() => {});
        }
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("post image URL migration adds column once and is idempotent on existing database", async () => {
    const { directory, dbPath } = tmpDb();
    try {
        const db = new sqlite3.Database(dbPath);
        try {
            await new Promise((res, rej) => db.run("CREATE TABLE Posts (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT)", (err) => err ? rej(err) : res()));
            await new Promise((res, rej) => db.run("CREATE TABLE Users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT)", (err) => err ? rej(err) : res()));
        } finally {
            db.close(() => {});
        }
        await runMigration(applyPostImageUrlMigration, dbPath);
        const second = await runMigration(applyPostImageUrlMigration, dbPath);
        assert.ok(typeof second === "string" && second.includes("already present"), "re-run should report column already present");
        const db2 = new sqlite3.Database(dbPath);
        try {
            const columns = await new Promise((res, rej) => db2.all("PRAGMA table_info(Posts)", (err, rows) => err ? rej(err) : res(rows)));
            assert.ok(columns.some((c) => c.name === "postImageUrl"), "postImageUrl column should exist");
        } finally {
            db2.close(() => {});
        }
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("post image URL migration is a no-op when the column already exists", async () => {
    const { directory, dbPath } = tmpDb();
    try {
        const db = new sqlite3.Database(dbPath);
        try {
            await new Promise((res, rej) => db.run("CREATE TABLE Posts (id INTEGER PRIMARY KEY AUTOINCREMENT, postImageUrl VARCHAR(255), title TEXT)", (err) => err ? rej(err) : res()));
        } finally {
            db.close(() => {});
        }
        const result = await runMigration(applyPostImageUrlMigration, dbPath);
        assert.ok(typeof result === "string" && result.includes("already present"), "should not re-add existing column");
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});