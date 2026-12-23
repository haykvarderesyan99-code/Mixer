import sqlite3 from "sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Safe cleanup for orphaned auto-provisioned placeholder rows (contract D5a).
 *
 * When a Supabase identity is re-linked from its auto-provisioned placeholder
 * row to a proven legacy row, the placeholder keeps `supabase_id = NULL`.
 * Such rows are recognizable: `username` starts with `supabase_` and the
 * legacy `password` is empty.
 *
 * Safety rules:
 * - DRY RUN by default; deletion requires the explicit `--apply` flag.
 * - A row is only ever a candidate when ALL of the following hold:
 *     supabase_id IS NULL
 *     password = ''
 *     username LIKE 'supabase\_%' ESCAPE '\'
 *     deletedAt IS NULL
 * - Candidates with ANY dependent row (posts, comments, reactions, follows,
 *   chat membership, messages) are skipped and reported.
 * - Nothing else is ever deleted. Legacy users are never touched.
 */
const CANDIDATE_PATTERN = "supabase\\_%";

const DEPENDENCIES = [
    { table: "Posts", column: "authorId" },
    { table: "Comments", column: "userId" },
    { table: "PostReactions", column: "userId" },
    { table: "CommentReactions", column: "userId" },
    { table: "Follows", column: "\"from\"" },
    { table: "Follows", column: "\"to\"" },
    { table: "Members", column: "userId" },
    { table: "Messages", column: "userId" },
];

function all(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (error, rows) => (error ? reject(error) : resolve(rows)));
    });
}

function run(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(error) {
            if (error) reject(error);
            else resolve({ changes: this.changes });
        });
    });
}

export function listPlaceholderCandidates(db) {
    return all(
        db,
        "SELECT id, username, createdAt FROM Users WHERE supabase_id IS NULL AND password = '' AND username LIKE ? ESCAPE '\\' AND deletedAt IS NULL ORDER BY id ASC",
        [CANDIDATE_PATTERN],
    );
}

export async function countDependents(db, userId) {
    let total = 0;
    for (const { table, column } of DEPENDENCIES) {
        const rows = await all(db, `SELECT COUNT(*) AS count FROM ${table} WHERE ${column} = ?`, [userId]);
        total += rows[0]?.count ?? 0;
    }
    return total;
}

export async function cleanupOrphanedPlaceholders({ databasePath, apply = false, log = console.log } = {}) {
    const db = new sqlite3.Database(databasePath);
    const summary = { candidates: 0, deletable: [], skipped: [] };

    try {
        const candidates = await listPlaceholderCandidates(db);
        summary.candidates = candidates.length;

        for (const candidate of candidates) {
            const dependents = await countDependents(db, candidate.id);
            if (dependents > 0) {
                summary.skipped.push({ id: candidate.id, username: candidate.username, dependents });
                log(`SKIP id=${candidate.id} username=${candidate.username} dependents=${dependents}`);
                continue;
            }
            summary.deletable.push({ id: candidate.id, username: candidate.username });
            log(`${apply ? "DELETE" : "WOULD DELETE"} id=${candidate.id} username=${candidate.username}`);
        }

        if (apply && summary.deletable.length > 0) {
            await run(db, "BEGIN IMMEDIATE");
            try {
                for (const row of summary.deletable) {
                    await run(db, "DELETE FROM Users WHERE id = ? AND supabase_id IS NULL AND password = ''", [row.id]);
                }
                await run(db, "COMMIT");
            } catch (error) {
                await run(db, "ROLLBACK");
                throw error;
            }
        }

        log(
            `Done (${apply ? "apply" : "dry-run"}): candidates=${summary.candidates} deletable=${summary.deletable.length} skipped=${summary.skipped.length}`,
        );
        return summary;
    } finally {
        await new Promise((resolve) => db.close(resolve));
    }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const args = process.argv.slice(2);
    const apply = args.includes("--apply");
    const pathArg = args.find((arg) => !arg.startsWith("--"));
    const databasePath = pathArg
        ? path.resolve(pathArg)
        : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/database.sqlite");

    cleanupOrphanedPlaceholders({ databasePath, apply }).catch((error) => {
        console.error(error instanceof Error ? error.message : "Placeholder cleanup failed.");
        process.exitCode = 1;
    });
}
