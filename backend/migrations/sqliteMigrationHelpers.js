/**
 * Shared helpers for the additive SQLite migrations in this directory.
 *
 * Every migration is written to be safe to re-run (idempotent) and safe to
 * run from a second process that starts at the same time as the first one.
 */

/** How long a migration connection waits on a competing writer before erroring. */
export const MIGRATION_BUSY_TIMEOUT_MS = 5000;

/**
 * Configure a freshly opened migration connection so a concurrent startup
 * waits for the other process's write lock instead of failing with
 * SQLITE_BUSY.
 */
export function configureMigrationDatabase(db) {
    db.configure("busyTimeout", MIGRATION_BUSY_TIMEOUT_MS);
}

/** True when an ALTER TABLE failed only because a competing process added the column first. */
export function isDuplicateColumnError(error) {
    return error instanceof Error && /duplicate column name/i.test(error.message);
}

/** Promise wrapper around PRAGMA table_info for a single table. */
export function tableColumns(db, table) {
    return new Promise((resolve, reject) => {
        db.all(`pragma table_info("${table}")`, (error, rows) => {
            if (error) return reject(error);
            resolve(Array.isArray(rows) ? rows : []);
        });
    });
}

/** Promise wrapper around a single db.run statement. */
export function runStatement(db, sql) {
    return new Promise((resolve, reject) => {
        db.run(sql, (error) => (error ? reject(error) : resolve()));
    });
}

/** Close a migration connection without ever throwing synchronously. */
export function closeDatabase(db) {
    return new Promise((resolve) => {
        db.close(() => resolve());
    });
}
