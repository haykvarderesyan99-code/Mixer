# Mixer — Supabase Schema Drift Diagnosis & Recovery Plan

**Date:** 2026-12-26 · **Author:** CodeGPT (architecture / independent review) · **Status:** diagnosis complete; fixes applied in code; **production migration NOT executed** (owner approval required)

## 1. Symptom (as observed in the running app)

1. **Direct messages:** panel shows **“Failed to load conversations”**.
2. **Home feed:** panel stays on **“Account linked. Loading your feed…”** indefinitely.

## 2. How this was diagnosed (reproducible, no secrets)

The deployed Supabase project was probed through its REST API using the frontend's public
publishable key (`frontend/.env.local` → `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`)
and **PostgREST column-existence semantics**:

- HTTP `42703` → the table exists but the requested column does **not** exist.
- HTTP `42501` / `401` → the table/column exists and anonymous access is denied by RLS/grants.
- `PGRST202` → the requested RPC function does not exist.

Commands used (no values printed, only statuses/codes):

```bash
node --env-file=frontend/.env.local <probe script that GETs /rest/v1/<table>?select=<cols>&limit=1>
```

## 3. Findings — deployed schema vs repository migrations

| Object / column | Migration that defines it | Deployed project | Impact |
|---|---|---|---|
| `profiles` (`username, display_name, avatar_url, bio, created_at`) | 0001 | ✅ present | — |
| `profiles.is_private` | 0005 | ❌ missing | privacy-aware profile/chat policies unavailable |
| `chats` (`id, created_by, created_at`) | 0002 | ✅ present | — |
| `chats.direct_participant_low/high` | 0003 | ❌ missing | `useChats` select fails → **“Failed to load conversations”**; backend `supabaseChatAccess` also selects them |
| `chat_members` (`chat_id, user_id, joined_at`) | 0002 | ✅ present | — |
| `chat_members.last_read_at` | 0002 (CREATE TABLE only) | ❌ missing | `useChats` select fails → **“Failed to load conversations”**; read receipts fail |
| `messages` (`id, chat_id, sender_id, content, created_at, reply_to_id, attachment_url, attachment_type, deleted_at`) | 0002 | ✅ present | — |
| `public.create_direct_chat(uuid)` RPC | 0003 / replaced by 0005 | ❌ missing | creating a conversation always fails |
| `ai_conversations`, `ai_messages`, `ai_usage` | 0004 | ❌ missing | expected: **not used** by the backend (SQLite persistence decision still in force) |
| Storage buckets `avatars`, `media` | 0001 / 0002 | ❌ missing | media storage not provisioned on this project |

**Conclusion:** the deployed database is behind the repository migrations by 0002 (partial),
0003 and 0005. The direct-message feature cannot function until those migrations are applied.

### Additional repo defect found

`0002_messages_realtime.sql` defines `chat_members.last_read_at` only inside
`create table if not exists public.chat_members (...)`. A project that already had a
pre-0002 `chat_members` table (this one) never receives the column even if 0002 is re-run.
**Added:** `supabase/migrations/0006_chat_members_last_read_at.sql` — additive,
idempotent `alter table public.chat_members add column if not exists last_read_at timestamptz;`

## 4. Second failure — Home feed stuck loading (application bug, not database)

`frontend/src/components/PersistentFeed.tsx` computed:

```ts
const loading = feedLoading || (legacyProvisioningStatus === "ready"
  && legacyUserId !== null && !error && posts.length === 0);
```

When the backend successfully returns an **empty** feed (`posts: []`, `total: 0`), `loading`
stays `true` forever because there is no "a load already completed" flag. The empty state at
the bottom of the component (`!error && posts.length === 0`) is therefore unreachable.

**Fix applied by CodeGPT:** track `loadedForUser` (set when a `replace` load completes) and
require `loadedForUser !== legacyUserId` in the loading condition. A successful empty response
now leaves the loading state and shows the real empty state; an error still shows the error state.

## 5. Third finding — chat errors were masked

`useChats` did `err instanceof Error ? err.message : "Failed to load conversations"`, but
Supabase returns plain `PostgrestError` objects (not `Error` instances), so the actual
database error (e.g. `column chat_members.last_read_at does not exist`) was always replaced by
the generic message.

**Fix applied by CodeGPT:** `describeChatLoadError()` in `useChats.ts` and
`chatErrorMessage()` in `PersistentChatWorkspace.tsx` now surface the real message and explain
schema drift (`42703` / `PGRST202` / "does not exist" → "Chat database schema is out of date.
Apply the Supabase migrations in supabase/migrations (0002–0006) to this project.").

## 6. Owner action required — apply migrations (NOT executed)

The owner must run the following **in order** in the Supabase SQL editor (or `supabase db push`)
for the deployed project. All files are written to be additive/idempotent; **back up/snapshot
first**; no data is deleted or rewritten.

**Verified order — conditional on the owner confirming remote migration history and the deployed
schema first:**

1. `supabase/migrations/0001_foundation.sql` — profiles table, trigger, RLS and the private
   `avatars` bucket. Creates the broad profile select policy that 0005 replaces, so 0001 must run
   **before** 0005. Idempotent; safe to re-run if already applied. (The `media` bucket is created
   by 0002, not 0001.)
2. `supabase/migrations/0002_messages_realtime.sql` — `chats`, `chat_members`, `messages`,
   Realtime publication, and the private `media` bucket with interim storage policies. Re-runnable.
3. `supabase/migrations/0006_chat_members_last_read_at.sql` — adds `chat_members.last_read_at`
   when missing. **Must run before 0003 on the drifted database:** 0003 contains
   `grant update (last_read_at) on public.chat_members to authenticated;`, which fails with
   `column "last_read_at" of relation "chat_members" does not exist` on a pre-existing
   `chat_members` table because 0002 only declares `last_read_at` inside
   `CREATE TABLE IF NOT EXISTS` (existing tables never receive the column).
4. `supabase/migrations/0003_chat_authorization.sql` — direct-participant pair columns/unique
   index, `is_chat_member`, `create_direct_chat`, chat/message policies, and the owner-only
   `media` storage policies plus bucket limits/MIME allowlist.
5. `supabase/migrations/0005_profile_privacy.sql` — `profiles.is_private`, the privacy-aware
   profile select policy, and the privacy-aware `create_direct_chat` RPC (needs the
   `chats.direct_participant_*` columns created by 0003, so it must run after 0003).

**Equivalent order for the reported drifted state:**
`0001 → 0002 → 0006 → 0003 → 0005`.

**Deferred (excluded):** `supabase/migrations/0004_ai_conversations.sql` — backend AI conversations
remain in SQLite until the owner separately approves the Supabase AI conversation migration and
its policies/usage accounting.

**Rejected — do NOT apply:** `supabase/migrations/0007_media_cross_user_sign.sql`. The independently
reviewed candidate added a `SELECT` policy (`USING (bucket_id = 'media')`) that would let every
authenticated user read/sign any object in the private `media` bucket (it would break
`supabase/tests/0006_storage_access.test.sql`, "media owner cannot read another user object"), is
not idempotent (plain `CREATE POLICY` without `DROP POLICY IF EXISTS`) and duplicates existing
policies under different names. It must not be applied and must not be replaced with another broad
authenticated `SELECT` policy. See `docs/adr/0001-media-access.md` for the secure cross-viewer
options and the owner decisions they require.

### Post-apply verification

Re-run the same REST probe; expected results:

- `chats?select=direct_participant_low` → `42501` (column exists; RLS denies anon) instead of `42703`
- `chat_members?select=last_read_at` → `42501` instead of `42703`
- `profiles?select=is_private` → `42501` instead of `42703`
- `rpc/create_direct_chat` exists (`PGRST202` gone)
- storage bucket `avatars` / `media` exist
- UI: Direct messages list loads; creating a conversation works; read receipts persist.

## 7. Not done (requires explicit approval)

- No production migration was run.
- No buckets were created.
- No data was moved or deleted.
- No Cloudflare R2 / TURN changes.
