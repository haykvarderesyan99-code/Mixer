import sqlite3 from "sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    configureMigrationDatabase,
    isDuplicateColumnError,
} from "./sqliteMigrationHelpers.js";

/**
 * Additive, idempotent migration for comment threads: adds the nullable
 * `parentCommentId` self-reference to Comments.
 *
 * Replaces the legacy CommonJS `0002_add_parent_comment_id.js` umzug-style
 * script, which cannot run in this ESM package and was never wired into
 * startup. `CommentService` filters and writes `parentCommentId`, so an
 * existing database created before comment threads existed would fail every
 * comment query until this column exists.
 *
 * The column definition matches what `sequelize.sync()` generates on a fresh
 * database: `integer references Comments(id) on delete cascade on update cascade`.
 * Safe to re-run; never touches existing rows or other tables.
 */
export function applyParentCommentIdMigration(databasePath) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(databasePath, (openError) => {
            if (openError) return reject(openError);
            configureMigrationDatabase(db);
            db.all("pragma table_info(Comments)", (pragmaError, columns) => {
                if (pragmaError) return db.close(() => reject(pragmaError));
                if (!columns?.length) {
                    return db.close(() => reject(new Error("Comments table does not exist.")));
                }
                if (columns.some((column) => column.name === "parentCommentId")) {
                    return db.close((closeError) => (
                        closeError ? reject(closeError) : resolve("parentCommentId column already present.")
                    ));
                }
                db.run(
                    `alter table Comments add column parentCommentId integer references Comments(id) on delete cascade on update cascade`,
                    (alterError) => {
                        if (alterError && !isDuplicateColumnError(alterError)) {
                            return db.close(() => reject(alterError));
                        }
                        db.close((closeError) => {
                            if (closeError) return reject(closeError);
                            resolve(
                                alterError
                                    ? "parentCommentId column already present."
                                    : "parentCommentId column added to Comments.",
                            );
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
    applyParentCommentIdMigration(databasePath)
        .then((message) => console.log(`Comment thread migration: ${message} (${databasePath})`))
        .catch((error) => {
            console.error(`Comment thread migration failed: ${error instanceof Error ? error.message : String(error)}`);
            process.exitCode = 1;
        });
}
