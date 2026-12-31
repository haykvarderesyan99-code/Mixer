import sqlite3 from "sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configureMigrationDatabase } from "./sqliteMigrationHelpers.js";

/**
 * Additive, idempotent query-support indexes for the legacy SQLite schema.
 *
 * Each index is justified by an actual query predicate in the service layer:
 *   - Follows(from, to)            -> getRequest / getFollowStatus / unfollow / canViewerAccessPost
 *   - Follows(to, approved)        -> getFollowers / getFollowerCount
 *   - Members(chatId, userId)      -> isMember / markChatRead / deleteConversationForUser
 *   - Messages(chatId, createdAt)  -> getUserMessages ordering / latest-message lookup
 *   - Comments(postId)             -> post comment include
 *   - PostReactions(postId, userId)-> findReaction / findAllReactions
 *
 * Safe to re-run: every statement uses CREATE INDEX IF NOT EXISTS and never
 * modifies or deletes existing rows or tables.
 */
const INDEX_STATEMENTS = [
    "create index if not exists follows_from_to_idx on Follows(\"from\", \"to\")",
    "create index if not exists follows_to_approved_idx on Follows(\"to\", approved)",
    "create index if not exists members_chat_user_idx on Members(chatId, userId)",
    "create index if not exists messages_chat_created_idx on Messages(chatId, createdAt)",
    "create index if not exists comments_post_idx on Comments(postId)",
    "create index if not exists post_reactions_post_user_idx on PostReactions(postId, userId)",
];

export function applyQueryIndexMigration(databasePath) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(databasePath, (openError) => {
            if (openError) return reject(openError);
            configureMigrationDatabase(db);
            const fail = (error) => db.close(() => reject(error));
            db.serialize(() => {
                let pending = INDEX_STATEMENTS.length;
                let failed = false;
                for (const statement of INDEX_STATEMENTS) {
                    db.run(statement, (error) => {
                        if (failed) return;
                        if (error) {
                            failed = true;
                            fail(error);
                            return;
                        }
                        pending -= 1;
                        if (pending === 0) {
                            db.close((closeError) => {
                                if (closeError) return reject(closeError);
                                resolve(INDEX_STATEMENTS.length);
                            });
                        }
                    });
                }
            });
        });
    });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const databasePath = process.argv[2]
        ? path.resolve(process.argv[2])
        : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/database.sqlite");
    applyQueryIndexMigration(databasePath)
        .then((count) => console.log(`Query index migration applied (${count} indexes): ${databasePath}`))
        .catch((error) => {
            console.error(error instanceof Error ? error.message : "Migration failed.");
            process.exitCode = 1;
        });
}
