import sqlite3 from "sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configureMigrationDatabase } from "./sqliteMigrationHelpers.js";

/**
 * Additive, idempotent feed-pagination index for the persistent social feed.
 * Supports `ORDER BY createdAt DESC` filtered/scoped by author (following feed)
 * without a full table scan. Safe to re-run; creates the index only if absent.
 * Does not modify any existing rows or tables.
 */
export function applyFeedIndexMigration(databasePath) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(databasePath, (openError) => {
            if (openError) return reject(openError);
            configureMigrationDatabase(db);
            db.serialize(() => {
                db.run(
                    "create index if not exists posts_author_created_idx on Posts(authorId, createdAt)",
                    (indexError) => {
                        db.close((closeError) => {
                            if (indexError) return reject(indexError);
                            if (closeError) return reject(closeError);
                            resolve();
                        });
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
    applyFeedIndexMigration(databasePath)
        .then(() => console.log(`Feed index migration applied: ${databasePath}`))
        .catch((error) => {
            console.error(error instanceof Error ? error.message : "Migration failed.");
            process.exitCode = 1;
        });
}
