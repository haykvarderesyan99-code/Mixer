# HYPERVERSA — Canonical Database Architecture

Owner: CodeGPT (database architecture). Final acceptance: GPT.
Status legend: EXISTING · PARTIALLY IMPLEMENTED · PROPOSED · MISSING · UNVERIFIED · BLOCKED

Evidence basis: repository files read in this session. No remote Supabase state
was inspected. No migration was applied. No shared schema file was changed.

## 1. Systems and what each one owns

| System | Location | Owns | Status |
|---|---|---|---|
| Supabase Auth | `auth.users` | Authentication identity (`auth.uid()`) | EXISTING |
| Supabase Postgres | `supabase/migrations/0001`–`0009` | Profiles, direct & group chats, messages, chat members, AI (deferred) | EXISTING (0001–0006), PARTIALLY IMPLEMENTED (0008–0009, see §4) |
| SQLite (Sequelize) | `backend/database.sqlite` | Posts, comments, reactions, follows, blocks, saved posts, notifications, academy progress, AI conversations, legacy users | EXISTING (live, written by the app) |
| Supabase Storage | buckets `avatars`, `media` | Binary media objects | EXISTING (paths referenced from SQLite `Posts.postImage`) |

Documented canonical decisions (`HYPERVERSA_DATABASE_MAP.md` §5) are confirmed by
the code paths reviewed:

| Domain | Canonical store | Confirmed by |
|---|---|---|
| Authentication identity | Supabase `auth.users.id` | `identityAuthentication.js` |
| Public profile (`is_private`) | Supabase `profiles` | `0005_profile_privacy.sql` |
| Follows, blocks | **SQLite** (`Follows`, `Blocks`) | `FollowButton` → `/follow/*`; `chatBlocking.js` |
| Posts, comments, reactions, saved posts | SQLite | `post/`, `comment/` services |
| Notifications, academy, AI conversations | SQLite | `notification/`, `academy/`, `ai/` |
| Direct messages | Supabase `chats` / `chat_members` / `messages` | `useChats`, `useMessages`, `create_direct_chat` |
| Group messages | Supabase `chats` / `chat_members` / `messages` (via `create_group_chat`) | `PersistentChatWorkspace` → RPC |
| Media objects | Supabase Storage | `avatars` / `media` policies in 0001/0002 |

## 2. Identity architecture

- Canonical identity: Supabase UUID (`auth.users.id` = `profiles.id`).
- Legacy identity: SQLite `Users.id` (integer). Bridge: `Users.supabase_id`
  (unique, nullable). The legacy integer is never a credential.
- Resolution: `IdentityService.resolveSupabaseUser` fails closed when no mapping
  exists or the account is suspended (`isSigninAllowed = false`).
- Rule: a UUID must never be coerced to an integer, and an integer must never
  be sent to Supabase RLS or RPCs.

## 3. Defects confirmed in the current code

### D-A (HIGH) — Original 0009 draft created Supabase follow/block tables that are never written
- The **original** 0009 draft created `public.follow` (`follower_id`, `followed_id`, `approved`)
  and `public.block` (`blocker_id`, `blocked_id`).
- The application writes follows and blocks only to SQLite (`/follow/*`,
  `/block/*`). No frontend or backend code writes these Supabase tables.
- Consequence in that draft: `create_group_chat` checked an always-empty graph. A private
  profile the requester follows in SQLite was rejected in the group path, and a
  user blocked in SQLite could be added to a group.
- The **revised 0009 candidate removes** these tables and no longer reads them, so
  D-A no longer applies to the candidate. The remaining privacy blocker is the
  stale `profiles.is_private` copy (D-C).
- Two follow graphs now disagree on schema and default:

| Concern | SQLite (canonical) | Supabase 0009 |
|---|---|---|
| Follow columns | `from`, `to` (integer) | `follower_id`, `followed_id` (uuid) |
| `approved` default | `true` | `false` |
| Block columns | `blockerId`, `blockedId` (integer) | `blocker_id`, `blocked_id` (uuid) |

### D-B (MEDIUM) — `0008` references the wrong column names
- `0008` reads `f.from` / `f.to`. It is superseded by `0009` for execution, but
  `0008` remains in history and must not be treated as authoritative.

### D-C (MEDIUM) — Group RPC private-profile rule depends on a stale privacy copy
- The revised 0009 still rejects private participants using
  `public.profiles.is_private`. Nothing writes that column; the canonical flag is
  backend SQLite `Users.isAccountPrivate`. A stale `false` would admit a private
  user, so the RPC is **not approved for apply** until a trusted privacy source
  or backend route exists. This is fail-open, not fail-closed, for stale data.

### D-D (LOW) — `0009` drops and recreates `create_group_chat`
- It is idempotent via `to_regprocedure`, and it leaves existing group rows
  unchanged. Acceptable, but re-running on a database where `0008` already ran
  must be verified (BLOCKED: no Postgres available).

### D-E (INFO) — Two messaging stacks
- Live product: Supabase `chats` / `chat_members` / `messages`.
- Unused: SQLite `Chats` / `Members` / `Messages` and the `dm:*` Socket.IO
  handlers. Retaining or retiring them is a product decision (see §7).

## 4. Migration status

| Migration | Purpose | Status |
|---|---|---|
| 0001–0003 | Foundation, messages/realtime, chat authorization (RLS) | EXISTING |
| 0004 `ai_conversations` | AI tables in Supabase | **DEFERRED** — SQLite is canonical for AI |
| 0005 `profile_privacy` | `profiles.is_private`, privacy-aware `create_direct_chat` | EXISTING |
| 0006 `chat_members_last_read_at` | Read marker | EXISTING |
| 0007 `media_cross_user_sign` | Cross-user media signing | **REJECTED** — do not apply |
| 0008 `group_chats` | `chats.name`, `create_group_chat` (v1) | PARTIALLY IMPLEMENTED (superseded by 0009; uses wrong columns) |
| 0009 `group_chat_hardening` | Revised candidate: idempotency key, no follow/block tables, no global signature | **CANDIDATE — NOT APPLIED / NOT ENABLED**; stale `is_private` blocker |

Local SQLite migrations (`backend/migrations/*`) are index/column additions that
are idempotent and wired at startup. See `HYPERVERSA_MIGRATION_STATUS.md`.

## 5. Integration contract

### 5.1 Social graph (follow / block)
- Writers: backend `/follow/*` and `/block/*` only (SQLite).
- Readers: backend (SQLite) for feeds, privacy, profiles.
- Supabase readers (`create_group_chat`, `create_direct_chat`) must NOT read an
  unsynced copy. The revised 0009 candidate no longer reads `follow`/`block`;
  it still reads the stale `profiles.is_private` copy and is therefore not
  enabled. Required target (PROPOSED, not implemented): one of
  (a) a server-side sync that mirrors approved follows, blocks, and the
  privacy flag into Supabase keyed by `supabase_id`, or (b) a backend route that
  validates group membership rules through the canonical SQLite checks.
  Option (a) keeps the database-side guarantee; option (b) keeps a single writer.
  Decision required from GPT before implementation.

### 5.2 Messaging
- Frontend reads and writes Supabase only (`chats`, `chat_members`, `messages`).
- Membership is enforced by RLS (`chats_select_member`, `messages_*_member`).
- Group creation goes only through `create_group_chat` (RPC, `authenticated`).
- No frontend query may target SQLite chat tables.

### 5.3 Identity
- Frontend sends Supabase UUIDs to Supabase.
- Backend accepts the Supabase JWT, resolves `supabase_id` → legacy `Users.id`,
  and fails closed on a missing or suspended mapping.

## 6. Security and RLS assessment

| Control | Status | Evidence |
|---|---|---|
| RLS enabled on `chats`, `chat_members`, `messages` | EXISTING | 0002 |
| Chat membership policy | EXISTING | 0003 (pgTAP tests exist) |
| Private-profile DM restriction | EXISTING | 0005 (pgTAP tests exist) |
| Group creation RLS / private & block rules | NOT ENABLED | 0009 candidate not applied; frontend disabled pending backend route/trusted mirror |
| `create_group_chat` execute restricted to `authenticated` | DESIGN ONLY (candidate) | `revoke`/`grant` present in 0009; not deployed |
| Block enforcement in group creation | NOT ENABLED | Candidate does not enforce it; matches direct-chat gap |
| Remote RLS parity with local files | UNVERIFIED | Remote project not inspected |

## 7. Decisions required (do not implement until decided)

1. **Social-graph synchronization (D-A):** option (a) DB mirror or option (b)
   backend-validated RPC. Owner: GPT. Affects 0009 and the follow/block writers.
2. **Legacy SQLite messaging (D-E):** retire or retain the unused `Chats`,
   `Members`, `Messages` REST API. Owner: GPT.
3. **0008 treatment:** leave as history (recommended) or mark superseded in
   a comment only. No rewrite of applied migration history.

## 8. Migration dependency graph

```
0001 foundation
 └─ 0002 messages_realtime
     └─ 0003 chat_authorization
         ├─ 0004 ai_conversations (DEFERRED)
         ├─ 0005 profile_privacy
         │   └─ 0006 chat_members_last_read_at
         ├─ 0007 media_cross_user_sign (REJECTED)
         └─ 0008 group_chats
             └─ 0009 group_chat_hardening  (depends on 0005 is_private + 0008 RPC shape)
```

## 9. Data preservation

- No table is dropped or truncated by any migration reviewed.
- The revised 0009 candidate adds a nullable `chats.group_idempotency_key` column
  and a partial unique index, and replaces the RPC; it creates no new tables and
  does not rewrite existing rows. (The original draft's `follow`/`block`/
  `group_signature` objects are not in the candidate.)
- Existing Supabase chat and message rows are not reclassified.
- Existing SQLite rows are untouched by this milestone.

## 10. Test results

| Test | Result |
|---|---|
| Supabase pgTAP RLS tests for 0008/0009 (group creation, idempotency, validation) | Candidate test file added (`supabase/tests/0009_group_chat_hardening.test.sql`); **NOT RUN** — requires disposable Postgres + pgTAP |
| Existing pgTAP tests 0003–0006 | **BLOCKED** — requires disposable Postgres + pgTAP; not run here |
| Local SQLite migration tests | See backend suite; not a PostgreSQL verification |
| Remote Supabase state | **BLOCKED** — no approval to access/apply |

## 11. Ordered database completion roadmap

1. **Decide D-A** (GPT). Blocking for any group-privacy claim.
2. **Review the candidate 0009 pgTAP test** (`supabase/tests/0009_group_chat_hardening.test.sql`) for idempotency/validation once a Postgres target exists; extend it with the approved-follow/block matrix only after a trusted source is chosen.
3. **Implement the chosen D-A sync** in backend (Kilo) with a regression test
   that a SQLite block/follow/privacy change is reflected before group creation.
   Until then, keep group creation disabled.
4. **Run pgTAP** against a disposable Postgres (BLOCKED until available).
5. **Owner-approved remote apply** of 0008/0009 after steps 2–4 pass.
6. Retire or retain legacy SQLite messaging per decision D-E.

## 12. Unverified integrations and blockers

- Live Supabase state, RLS parity, and RPC behavior — BLOCKED (no approval, no
  local Postgres).
- Group creation end-to-end in a browser — NOT TESTED (no authenticated session).
- OpenRouter independent review — BLOCKED (no confirmed free endpoint).
