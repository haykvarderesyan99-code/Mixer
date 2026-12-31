# HYPERVERSA — Migration Plan

Status legend: EXISTING · PARTIALLY IMPLEMENTED · PROPOSED · MISSING · UNVERIFIED

## 1. Current migration mechanisms (local SQLite)

| Mechanism | Location | Status |
|---|---|---|
| Feed index migration (`posts_author_created_idx`) | `backend/migrations/run-feed-index-migration.js` | EXISTING — wired at startup in `backend/index.js` (line ~103) |
| Query-support index migration (6 indexes) | `backend/migrations/run-query-index-migration.js` | EXISTING — wired at startup in `backend/index.js` (line ~104) |
| Saved-posts migration | `backend/migrations/run-saved-posts-migration.js` | EXISTING (modified in working tree, not yet reviewed in this pass) |
| Academy / post image URL migrations | `backend/migrations/run-academy-migration.js`, `run-post-image-url-migration.js` | EXISTING (untracked, not reviewed in this pass) |

**Execution order at startup** (verified in `backend/index.js`): `sequelize` connects → feed index migration → query index migration → HTTP listen. Each migration is awaited; a rejection aborts boot (fail-closed).

## 2. Idempotency approach

No migration ledger table exists. Idempotency relies on:
- `CREATE INDEX IF NOT EXISTS` for indexes.
- `PRAGMA table_info` checks before column additions.

**Decision (this milestone):** a ledger is NOT added. Current migrations are index-only and re-runnable with no data effect, so a ledger has no demonstrated need. Revisit when the first non-idempotent (data-changing or column-changing) SQLite migration is proposed.

Verified by: `backend/test/migrationsIdempotency.test.js`, `backend/test/queryIndexMigration.test.js`, `backend/test/feedIndexMigration.test.js` (all passing in the full backend run, 218 pass / 0 fail / 2 skipped).

## 3. Concurrency

NOT VERIFIED. There is no lock around startup migrations. Two simultaneous backend processes against the same SQLite file would both issue `CREATE INDEX IF NOT EXISTS`; SQLite serializes writes, so this is expected to be safe for index-only DDL, but no concurrent-start test exists. Treat as UNVERIFIED.

## 4. Planned migrations

| # | Migration | Purpose | Dependencies | Affected objects | Backfill | Security impact | Tests | Recovery |
|---|---|---|---|---|---|---|---|---|
| M1 | Query indexes (applied) | Support follow/member/message/comment/reaction lookups | none | Follows, Members, Messages, Comments, PostReactions | none | none (no data change) | `queryIndexMigration.test.js` | `DROP INDEX IF EXISTS <name>` (indexes only) |
| M2 | Supabase `0004_ai_conversations.sql` | AI conversation persistence | — | — | — | — | — | **DEFERRED — do not apply** |
| M3 | Supabase `0007_media_cross_user_sign.sql` | Cross-user signed media access | — | — | — | Would broaden private-media access | — | **REJECTED — do not apply** |

No new schema migration is proposed in this milestone.

## 5. Remote (Supabase) migrations

Remote state is **UNVERIFIED**. No remote migration has been applied or inspected against the live project in this milestone. Local files under `supabase/migrations/` are the only evidence. Owner approval is required before any remote apply.

## 6. Rules

- No remote migration without explicit owner approval.
- No `{ force: true }` sync.
- Every new migration must be idempotent, have a test, and document a recovery path.
- Migrations must not alter data without a documented backfill and a test that preserves row counts.
