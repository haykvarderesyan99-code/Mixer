import sqlite3 from "sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configureMigrationDatabase } from "./sqliteMigrationHelpers.js";

/**
 * Additive, idempotent migration for user blocking (Phase 3B).
 * Creates Blocks(blockerId, blockedId) with a unique constraint and lookup
 * index. Never touches existing rows/tables. Safe to re-run.
 */
export function applyBlocksMigration(databasePath) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(databasePath, (openError) => {
            if (openError) return reject(openError);
            configureMigrationDatabase(db);
            db.serialize(() => {
                db.run(
                    `create table if not exists Blocks (
                        id integer primary key autoincrement,
                        blockerId integer not null references Users(id) on delete cascade on update cascade,
                        blockedId integer not null references Users(id) on delete cascade on update cascade,
                        createdAt datetime not null,
                        updatedAt datetime not null
                    )`,
                    (e1) => {
            if (e1) return db.close(() => reject(e1));
            db.run("create unique index if not exists blocks_blocker_blocked_unique on Blocks(blockerId, blockedId)", (e2) => {
                    if (e2) return db.close(() => reject(e2));
                    db.run("create index if not exists blocks_blocked_idx on Blocks(blockedId)", (e3) => {
                        db.close((ce) => (e3 ? reject(e3) : ce ? reject(ce) : resolve()));
                    });
            });
                    },
                );
            });
        });
    });
}
