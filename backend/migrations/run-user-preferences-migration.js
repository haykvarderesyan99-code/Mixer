import sqlite3 from "sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configureMigrationDatabase, isDuplicateColumnError } from "./sqliteMigrationHelpers.js";

/**
 * Additive, idempotent migration for cross-device user settings (Phase P4).
 * Adds a `preferences` TEXT column to the Users table. The column stores
 * JSON-serialized user settings (appearance, notifications, etc.) so they
 * roam across devices instead of living only in browser localStorage.
 * Safe to re-run; never touches existing rows/tables.
 */
export function applyUserPreferencesMigration(databasePath) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(databasePath, (openError) => {
            if (openError) return reject(openError);
            configureMigrationDatabase(db);
            const fail = (error) => {
                db.close(() => reject(error));
            };
            db.serialize(() => {
                // Check whether the column already exists before adding it.
                db.all(
                    `pragma table_info(Users)`,
                    (pragmaError, columns) => {
                        if (pragmaError) return fail(pragmaError);
                        const hasPreferences = Array.isArray(columns) &&
                            columns.some((c) => c.name === "preferences");
                        if (hasPreferences) {
                            db.close((ce) => {
                                if (ce) return reject(ce);
                                resolve();
                            });
                            return;
                        }
                        db.run(
                            `alter table Users add column preferences text`,
                            (alterError) => {
                                // A concurrent startup may have added the column
                                // between the pragma check and this ALTER.
                                if (alterError && !isDuplicateColumnError(alterError)) {
                                    return fail(alterError);
                                }
                                db.close((ce) => {
                                    if (ce) return reject(ce);
                                    resolve();
                                });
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
    applyUserPreferencesMigration(databasePath)
        .then(() => console.log(`User preferences migration applied: ${databasePath}`))
        .catch((error) => {
            console.error(error instanceof Error ? error.message : "Migration failed.");
            process.exitCode = 1;
        });
}
