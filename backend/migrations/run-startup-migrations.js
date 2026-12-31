/**
 * Single ordered entry point for the additive SQLite startup migrations.
 *
 * Every step is idempotent and safe to re-run. `backend/index.js` calls this
 * after `sequelize.sync()` so a fresh database and an existing database end up
 * with the same columns and indexes:
 *   - `sequelize.sync()` creates missing tables (and any model-declared
 *     indexes) but never adds columns to a table that already exists;
 *   - the migrations below add the columns/indexes that older databases lack.
 *
 * Order matters where a later migration depends on an earlier object, but the
 * whole list is safe in any order because each step only relies on tables that
 * `sequelize.sync()` has already created.
 */

import { applySavedPostsMigration } from "./run-saved-posts-migration.js";
import { applyPostImageUrlMigration } from "./run-post-image-url-migration.js";
import { applySupabaseIdentityMigration } from "./run-supabase-identity-migration.js";
import { applyParentCommentIdMigration } from "./run-parent-comment-id-migration.js";
import { applyBlocksMigration } from "./run-blocks-migration.js";
import { applyNotificationsMigration } from "./run-notifications-migration.js";
import { applyFeedIndexMigration } from "./run-feed-index-migration.js";
import { applyQueryIndexMigration } from "./run-query-index-migration.js";
import { applyUserPreferencesMigration } from "./run-user-preferences-migration.js";

export const STARTUP_MIGRATIONS = [
    { name: "saved-posts", apply: applySavedPostsMigration },
    { name: "post-image-url", apply: applyPostImageUrlMigration },
    { name: "supabase-identity", apply: applySupabaseIdentityMigration },
    { name: "parent-comment-id", apply: applyParentCommentIdMigration },
    { name: "blocks", apply: applyBlocksMigration },
    { name: "notifications", apply: applyNotificationsMigration },
    { name: "feed-index", apply: applyFeedIndexMigration },
    { name: "query-index", apply: applyQueryIndexMigration },
    { name: "user-preferences", apply: applyUserPreferencesMigration },
];

/**
 * Run every startup migration against `databasePath` in order. Resolves with
 * the list of applied migration names. Rejects on the first failure so the
 * caller can refuse unsafe startup; because every step is idempotent, a retry
 * after a partial failure completes the remaining work.
 */
export async function runStartupMigrations(databasePath) {
    const applied = [];
    for (const migration of STARTUP_MIGRATIONS) {
        await migration.apply(databasePath);
        applied.push(migration.name);
    }
    return applied;
}
