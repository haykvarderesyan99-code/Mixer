import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sqlite3 from "sqlite3";
import { applyFeedIndexMigration } from "../migrations/run-feed-index-migration.js";

function query(dbPath, sql) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(dbPath, (e) => {
            if (e) return reject(e);
            db.all(sql, (err, rows) => db.close(() => (err ? reject(err) : resolve(rows))));
        });
    });
}

test("feed index migration is additive and idempotent on isolated copy", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-feedidx-"));
    const dbPath = path.join(dir, "database.sqlite");
    try {
        await query(dbPath, "create table Posts (id integer primary key, authorId integer, createdAt datetime, title varchar(255));");
        await query(dbPath, "insert into Posts(authorId, createdAt, title) values (1, datetime('now'), 'keep');");

        await applyFeedIndexMigration(dbPath);
        await applyFeedIndexMigration(dbPath); // idempotent re-run

        const indexes = await query(dbPath, "select name from sqlite_master where type='index' and tbl_name='Posts'");
        assert.ok(indexes.some((i) => i.name === "posts_author_created_idx"));
        const rows = await query(dbPath, "select title from Posts");
        assert.equal(rows.length, 1);
        assert.equal(rows[0].title, "keep");
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
