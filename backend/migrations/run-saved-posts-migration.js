import sqlite3 from "sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configureMigrationDatabase } from "./sqliteMigrationHelpers.js";

/**
 * Additive, idempotent migration for persistent saved posts (Phase 3B).
 * Creates the SavedPosts table with a unique (userId, postId) constraint and
 * a lookup index. Safe to re-run; never touches existing rows/tables.
 */
export function applySavedPostsMigration(databasePath) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(databasePath, (openError) => {
            if (openError) return reject(openError);
            configureMigrationDatabase(db);
            // Close the handle on every failure path so a failed migration never
            // leaves an open SQLite connection behind.
            const fail = (error) => {
                db.close(() => reject(error));
            };
            db.serialize(() => {
                db.run(
                    `create table if not exists SavedPosts (
                        id integer primary key autoincrement,
                        userId integer not null references Users(id) on delete cascade on update cascade,
                        postId integer not null references Posts(id) on delete cascade on update cascade,
                        createdAt datetime not null,
                        updatedAt datetime not null
                    )`,
                    (e1) => {
                        if (e1) return fail(e1);
                        db.run(
                            "create unique index if not exists saved_posts_user_post_unique on SavedPosts(userId, postId)",
                                (e2) => {
                        if (e2) return fail(e2);
                                db.run(
                                    "create index if not exists saved_posts_user_created_idx on SavedPosts(userId, createdAt)",
                                        (e3) => {
                                            db.close((ce) => {
                                            if (e3) return reject(e3);
                                            if (ce) return reject(ce);
                                            resolve();
            });
                                    },
                        );
                            },
                        );
                    },
                );
            });
        });
    });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const databasePath = process.argv[2]
        ? path.resolve(process.argv[2])
        : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/database.sqlite");
    applySavedPostsMigration(databasePath)
        .then(() => console.log(`SavedPosts migration applied: ${databasePath}`))
        .catch((error) => {
            console.error(error instanceof Error ? error.message : "Migration failed.");
            process.exitCode = 1;
        });
}
