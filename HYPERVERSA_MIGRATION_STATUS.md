# HYPERVERSA — Migration Status

Status legend: EXISTING · PARTIALLY IMPLEMENTED · PROPOSED · MISSING · UNVERIFIED · BLOCKED · DEFERRED · REJECTED

Branch: `integration/mixer-completion`. Evidence is local unless a row says otherwise.
Remote Supabase state: **UNVERIFIED for every migration** (no remote inspection or
apply has been performed, and none is authorized).

## 1. Local SQLite (`backend/data/database.sqlite`)

Re-measured read-only in the reconciliation pass that produced this document:

| Check | Result | Status |
|---|---|---|
| `Users` row count | 12 | EXISTING (re-measured) |
| `Posts` row count | 0 | EXISTING (re-measured) |
| User-defined indexes (excluding `sqlite_autoindex%`) | 18 | EXISTING (re-measured) |
| Startup wiring of both index migrations | `backend/index.js` (feed + query index) | EXISTING (code read; not re-executed in this pass) |
| Backend test suite (220 tests, 218 pass, 2 skipped) | from an earlier run | UNVERIFIED for this pass — re-run required to confirm |

No migration was executed in this pass. No data was changed.

## 2. Supabase migration files (local evidence)

Tracked in git (committed): `0001`, `0002`, `0003`, `0004` (file present), `0005`.
Untracked (exist only in the working tree): `0006`, `0007`, `0008`, `0009`, `0010`.

| Migration | Purpose | Git | Local status | Remote status |
|---|---|---|---|---|
| `0001_foundation` | Profiles, base schema | tracked | EXISTING | UNVERIFIED |
| `0002_messages_realtime` | Chats, members, messages, RLS | tracked | EXISTING | UNVERIFIED |
| `0003_chat_authorization` | Membership RLS, `is_chat_member`, direct-chat uniqueness | tracked | EXISTING | UNVERIFIED |
| `0004_ai_conversations` | AI tables in Supabase | tracked | **DEFERRED** — SQLite is canonical for AI | not applied (intentional) |
| `0005_profile_privacy` | `profiles.is_private`, privacy-aware `create_direct_chat` | tracked | EXISTING | UNVERIFIED |
| `0006_chat_members_last_read_at` | Read marker column | untracked | EXISTING (local file) | UNVERIFIED |
| `0007_media_cross_user_sign` | Cross-user media signing | untracked | **REJECTED** — never apply | not applied (intentional) |
| `0008_group_chats` | `chats.name`, first `create_group_chat` | untracked | PARTIALLY IMPLEMENTED — superseded by 0009 | UNVERIFIED |
| `0009_group_chat_hardening` | Candidate hardened group creation | untracked | **CANDIDATE — NOT APPROVED FOR APPLY** (file header says so) | UNVERIFIED |
| `0010_group_chat_trusted_creation` | Service-role-only trusted creation RPC | untracked | **CANDIDATE — NOT APPROVED FOR APPLICATION** | UNVERIFIED |

Note: git has never contained 0008, 0009 or 0010 in any commit (`git log --all`
returned nothing for those paths). Their presence on disk is not evidence of
application anywhere.

## 3. Group-chat migration conflicts (verified in file contents)

These conflicts mean 0009 and 0010 cannot both be applied as written.

| # | Conflict | Evidence |
|---|---|---|
| C1 | Two idempotency columns on `chats`: `group_idempotency_key` (0009) and `idempotency_key` (0010) | `grep` of both files |
| C2 | Two group RPCs: `create_group_chat(uuid[], text)` (0009, granted `authenticated`) and `create_group_chat_trusted(uuid, uuid[], text, text)` (0010, granted `service_role`) | `grep` of both files |
| C3 | 0010's revoke targets `create_group_chat(uuid[])`, a signature that 0009 no longer defines. The live `authenticated` grant on `create_group_chat(uuid[], text)` is not revoked by 0010 | 0010 revoke line; 0009 function header |
| C4 | 0009 enforces privacy via `profiles.is_private`, which its own header says is a stale copy. The approved decision is SQLite canonical for privacy | 0009 header lines 5–12 |
| C5 | 0009 has no block check. Block enforcement is absent | 0009 read (no `public.block` reference) |
| C6 | 0009's test file matches 0009; 0010's test matches 0010. No test runs both | file contents |

Consequence: group creation is **not** safe to apply in its current form. A browser
can still call the `authenticated` RPC from 0009 with a client-supplied member list,
and that path enforces neither the SQLite privacy nor the block rules.

## 4. Pending decision required before any group migration is applied

Pick one group creation model and make 0009 and 0010 consistent with it:

- **Model A (recommended):** trusted backend only. Keep 0010's service-role RPC.
  Revoke `authenticated` execution of `create_group_chat(uuid[], text)` and do not
  grant it again. Retire 0009's client path. Use one idempotency column.
- **Model B:** client path with a synced social graph. Not available until a trusted
  mirror of SQLite follows/blocks exists in Supabase.

Model A is consistent with the approved architecture. Model B requires a sync that
does not exist.

## 4b. Verified in a real PostgreSQL 17 engine (scratch, 2026-12-29)

See `HYPERVERSA_SQL_FUNCTION_INVENTORY.md` §6 for the commands and results.

- 0008 does not parse on PostgreSQL 17 (`syntax error at or near "declare"`). Do not apply.
- After 0009 + 0010, `authenticated` still has EXECUTE on `create_group_chat(uuid[], text)` (conflict C3 confirmed by privilege check, not only by text).
- New candidate **0011** (`0011_group_chat_client_revoke.sql`) revokes the client path. Verified: authenticated/anon cannot execute it; service_role can execute the trusted RPC.
- New candidate **0012** (`0012_messaging_unread_view.sql`) adds `chat_unread_counts` (security_invoker). Verified 9/9 checks, including non-member zero-row and soft-delete exclusion.
- Scope: PGlite is PostgreSQL 17 but not Supabase. `auth`/`storage` are stubs. This is not remote parity.

## 5. Open items

- Concurrent-startup behavior for SQLite migrations: UNVERIFIED (no test).
- Remote Supabase RLS and migration parity: UNVERIFIED (requires owner-authorized check).
- Postgres/pgTAP execution of 0003–0006 and 0008–0010: BLOCKED (no local PostgreSQL; Docker daemon not running).
- Migration ledger: intentionally not added (no demonstrated need).
- `0008` and `0009` were never committed; their history is therefore not auditable from git.

## 6. Database infrastructure pass (2026-12-31)

### SQLite — verified and fixed
- Startup migrations are now driven by one ordered list:
  `backend/migrations/run-startup-migrations.js` (`STARTUP_MIGRATIONS`), called
  from `backend/index.js` after `sequelize.sync()`.
- **Defect found and fixed:** `backend/index.js` called
  `applyUserPreferencesMigration(sqliteDbPath)` without importing it
  (`ReferenceError` at startup → the backend could not start and closed the
  Sequelize connection). Replaced the individual calls with `runStartupMigrations`.
- **Missing wiring fixed:** `applySupabaseIdentityMigration` (`Users.supabase_id`
  + unique index) and a new `applyParentCommentIdMigration`
  (`Comments.parentCommentId`) are now applied at startup. The old
  `migrations/0002_add_parent_comment_id.js` is a CommonJS umzug-style script that
  cannot run in this ESM package and was never executed.
- Blocks and Notifications migrations are now included in the same list too.
- Hardening: every migration sets `busyTimeout = 5000` (concurrent-startup waits
  instead of `SQLITE_BUSY`), column-adding migrations treat a concurrent
  "duplicate column name" result as already applied, and the blocks/notifications
  migrations close their connection on error.
- Tests: `backend/test/sqliteMigrations.test.js` (8 tests) — startup wiring,
  fresh database, legacy-schema upgrade with data preservation, idempotency,
  fail-closed partial failure + recovery, concurrent startup, parent-comment
  migration, FK declarations/enforcement.

### Supabase — verified dependency order (SQL inspection only)
Verified order: **`0001 → 0002 → 0006 → 0003 → 0005`**.
`0006` must precede `0003` because `0003` contains
`grant update (last_read_at) on public.chat_members to authenticated`, which fails
when a pre-`0002` `chat_members` table never received the column (0002 declares it
only inside `CREATE TABLE IF NOT EXISTS`). Detailed guide:
`docs/SUPABASE_MIGRATION_APPLY_GUIDE.md`.
Excluded as before: `0004` (deferred), `0007` (rejected), `0008`–`0012` (not approved;
`0010`+`0011` only with owner approval on staging, together, in order).
Remote state: **UNVERIFIED** (no remote action). Local PostgreSQL/Supabase CLI
execution: **BLOCKED** (Docker daemon not running).

### Schema reconciliation fix (Supabase)
- `frontend/src/hooks/useChats.ts` selected `chats.name`, a column that only the
  unapproved group-chat migrations (`0008`/`0010`) create. On the approved schema
  that select fails with `42703` and breaks direct-message loading. Added a
  fallback: select `chats.name` when present, otherwise select the approved
  direct-chat columns and treat `name` as `null`.
- All other Supabase queries inspected use approved columns
  (`chat_members.last_read_at`, `chats.direct_participant_low/high`,
  `profiles.is_private`, `messages.*`) from the approved chain.
- Local SQLite schema `backend/data/database.sqlite` was reconciled read-only
  against every Sequelize model: all 15 models/tables and every attribute column
  match (no missing/extra columns), 18 user-defined indexes present.

### Storage findings
- No seven-day signed URL exists in current code: `backend/lib/supabaseStorage.js`
  uses short-lived signed URLs (10-minute default, 1-minute min, 1-hour max),
  owner-folder-only signing under RLS, and the object path is stored (never a
  signed URL). `signPostMedia` is owner-only; cross-user viewing remains
  intentionally disabled pending the owner decision in `docs/adr/0001-media-access.md`.
