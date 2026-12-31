import sqlite3 from "sqlite3";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configureMigrationDatabase, isDuplicateColumnError } from "./sqliteMigrationHelpers.js";

export function applySupabaseIdentityMigration(databasePath) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(databasePath, (openError) => {
            if (openError) return reject(openError);
            configureMigrationDatabase(db);
            db.all("pragma table_info(Users)", (tableError, columns) => {
                if (tableError) return db.close(() => reject(tableError));
                if (!columns?.length) return db.close(() => reject(new Error("Users table does not exist.")));

                const migration = (done) => {
                    if (columns.some((column) => column.name === "supabase_id")) return done();
                    db.run("alter table Users add column supabase_id varchar(255)", (alterError) => {
                        // A concurrent startup may have added the column
                        // between the pragma check and this ALTER.
                        if (alterError && !isDuplicateColumnError(alterError)) return done(alterError);
                        done();
                    });
                };

                db.serialize(() => {
                    migration((migrationError) => {
                        if (migrationError) return db.close(() => reject(migrationError));
                        db.run("create unique index if not exists users_supabase_id_idx on Users(supabase_id)", (indexError) => {
                            db.close((closeError) => {
                                if (indexError) return reject(indexError);
                                if (closeError) return reject(closeError);
                                resolve();
                            });
                        });
                    });
                });
            });
        });
    });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const databasePath = process.argv[2]
        ? path.resolve(process.argv[2])
        : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/database.sqlite");
    applySupabaseIdentityMigration(databasePath)
        .then(() => console.log(`Migration applied: ${databasePath}`))
        .catch((error) => {
            console.error(error instanceof Error ? error.message : "Migration failed.");
            process.exitCode = 1;
        });
}
