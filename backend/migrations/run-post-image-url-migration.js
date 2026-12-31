import sqlite3 from "sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configureMigrationDatabase, isDuplicateColumnError } from "./sqliteMigrationHelpers.js";

/**
 * Additive, idempotent migration: adds the legacy `postImageUrl` column to the
 * Posts table. New writes store only the durable storage path (`postImage`) and
 * keep `postImageUrl` null; signed retrieval URLs are short-lived (10-minute
 * default, 1-hour max), never persisted, and issued on demand by the
 * authorization-checked media-sign endpoints.
 *
 * Safe to re-run: the column is only added when it does not already exist.
 * Never touches existing rows or other tables.
 */
export function applyPostImageUrlMigration(databasePath) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(databasePath, (openError) => {
            if (openError) return reject(openError);
            configureMigrationDatabase(db);
            db.serialize(() => {
                db.all("PRAGMA table_info(Posts)", (pragmaErr, columns) => {
                    if (pragmaErr) {
                        db.close((ce) => reject(ce || pragmaErr));
                        return;
                    }
                    const hasColumn = Array.isArray(columns) && columns.some((c) => c.name === "postImageUrl");
                    if (hasColumn) {
                        db.close((ce) => {
                            if (ce) return reject(ce);
                            resolve("postImageUrl column already present.");
                        });
                        return;
                    }
                    db.run(
                        `alter table Posts add column postImageUrl varchar(255) default null`,
                        (alterErr) => {
                            // A second process may have added the column between the
                            // pragma check and this ALTER; treat that as success.
                            if (alterErr && !isDuplicateColumnError(alterErr)) {
                                return db.close((ce) => (ce ? reject(ce) : reject(alterErr)));
                            }
                            db.close((ce) => {
                                if (ce) return reject(ce);
                                resolve(
        alterErr
            ? "postImageUrl column already present."
            : "postImageUrl column added to Posts.",
                                );
                            });
                        },
                    );
                });
            });
        });
    });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const databasePath = process.argv[2]
        ? path.resolve(process.argv[2])
        : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/database.sqlite");
    applyPostImageUrlMigration(databasePath)
        .then((message) => console.log(`PostImageUrl migration: ${message} (${databasePath})`))
        .catch((error) => {
            console.error(`PostImageUrl migration failed: ${error instanceof Error ? error.message : String(error)}`);
            process.exitCode = 1;
        });
}
