# HYPERVERSA — SQL Function Inventory and Aggregation Architecture

Owner: CodeGPT (database). Status: evidence-backed. Remote Supabase: **UNVERIFIED**
(no remote inspection or apply was performed or authorized).

Evidence method: a scratch PostgreSQL 17 instance (`@electric-sql/pglite`,
in-process, no Docker, no network to Supabase) with minimal stubs for
`auth`/`storage`/`realtime`. Harness lives in `/tmp/hv-pglite-lab` (outside the
repo). Results below are from actual executions, not source reading alone.

## 1. Function inventory

| Function | Source | Kind | Security | search_path | Grants (verified in PG17) | Status |
|---|---|---|---|---|---|---|
| `set_updated_at()` | 0001 | trigger fn | invoker | default | n/a | APPLIED-LOCAL OK |
| `handle_new_user()` | 0001 | trigger on `auth.users` | DEFINER | `public` | not granted to clients (trigger) | APPLIED-LOCAL OK; **see §4 risk R3** |
| `is_chat_member(uuid)` | 0003 | RLS helper (SQL) | DEFINER | `''` | authenticated only (anon/public revoked) | APPLIED-LOCAL OK |
| `create_direct_chat(uuid)` | 0003, **redefined 0005** | RPC | DEFINER | `''`, row_security off | authenticated only (verified: true) | APPLIED-LOCAL OK; 0005 is the live body |
| `create_group_chat(uuid[])` | 0008 | RPC (superseded) | DEFINER | `''` | authenticated (verified) | PARTIAL; superseded by 0009 signature |
| `create_group_chat(uuid[], text)` | 0009 | RPC, client path | DEFINER | `''`, row_security off | **authenticated = TRUE** (verified) | CANDIDATE; **unsafe** (ignores SQLite privacy/blocks) |
| `create_group_chat_trusted(uuid,uuid[],text,text)` | 0010 | RPC, trusted | DEFINER | `''`, row_security off | service_role only (verified: true; authenticated false; anon false) | CANDIDATE; correct model |
| `is_ai_conversation_owner(uuid)` | 0004 | RLS helper | DEFINER | `''` | authenticated | **DEFERRED** — exclude |
| `set_ai_conversation_updated_at()` | 0004 | trigger fn | INVOKER | `''` | n/a | **DEFERRED** — exclude |

Callers (verified by grep of `frontend/src`, `frontend/pages`):
- `create_direct_chat` — called via `.rpc("create_direct_chat")` (the only live RPC call).
- `create_group_chat*` — **no frontend caller**. Group UI is disabled
  (`PersistentChatWorkspace.tsx` shows `GROUP_PENDING`, button `disabled`).
- Backend: `backend/lib/supabaseTrustedRpc.js` calls `create_group_chat_trusted`
  with the service-role key, through `backend/src/groups/groups.service.js`.
- Views/aggregates: none existed before this work.

## 2. Group-chat reconciliation (verified in PostgreSQL 17)

Applied order and result (scratch engine):

| Chain | Result |
|---|---|
| 0001,0002,0003,0005,0006,0008,0009 | **0008 FAILS to parse** (`syntax error at or near "declare"`) — defect in the candidate's `DO $$` / inner `as $$` quoting. 0008 is superseded anyway. |
| 0001,0002,0003,0005,0006,0009,0010 | PASS (0009 then 0010 both apply) |
| 0001,0002,0003,0005,0006,0010 | PASS |

**Finding C3 confirmed with privileges, not only text:** after 0009+0010,
`authenticated` **still has EXECUTE** on `create_group_chat(uuid[], text)`.
0010's revoke targets the one-argument signature that 0009 already removed.

### Conflict resolution

| Concept | Decision |
|---|---|
| Idempotency column | Use **`idempotency_key`** (0010). `group_idempotency_key` (0009) is retired. Both are candidates, so neither is live. |
| Client RPC `create_group_chat(uuid[], text)` | Must be revoked from `authenticated`. Done by additive **0011**. |
| Trusted RPC | `create_group_chat_trusted` (0010), service_role only. Kept. |
| Creator membership | Required and enforced (both candidates). |
| Membership counts | Persisted `chat_members` rows; the RPC returns `count(*)` of persisted rows, not requested input. |
| Idempotent replay | Creator-scoped `(created_by, idempotency_key)`; replay returns the same chat only for the identical member set. |

Verdict: 0009 and 0010 are **not** a coherent sequence as written. The
coherent path is **0010 as the model + 0011 as the additive revoke**, with the
0009 client function left in place but unexecutable. 0009 should not be applied.

## 3. New candidate migrations (unapplied)

### 0011_group_chat_client_revoke.sql — CANDIDATE, NOT APPROVED FOR APPLY
- Purpose: revoke EXECUTE on `create_group_chat(uuid[], text)` and the legacy
  `create_group_chat(uuid[])` from `public, anon, authenticated`; reassert
  trusted-RPC grants. Additive, idempotent, no data change.
- Verified: authenticated/anon cannot execute the client RPC; service_role can
  execute the trusted RPC; authenticated cannot execute the trusted RPC.

### 0012_messaging_unread_view.sql — CANDIDATE, NOT APPROVED FOR APPLY
- `public.chat_unread_counts` (view, `security_invoker = true`).
- Columns: `chat_id`, `unread_count int`.
- Logic: for each `chat_members` row of `auth.uid()`, count `messages` where
  `sender_id <> user_id`, `deleted_at is null`, and `created_at > last_read_at`
  (or `last_read_at` is null).
- Why a view and not a function: straightforward reporting; a native `COUNT`
  with a join. No custom function wraps a native aggregate.
- Authorization: `security_invoker` means RLS on `chat_members` and `messages`
  (both gated by `is_chat_member`) is evaluated for the caller. Non-members
  get zero rows.
- Required indexes: `messages (chat_id, created_at desc) where deleted_at is null`
  already exists in 0002. `chat_members (user_id)` exists from 0010 candidate;
  if 0010 is not applied, the index should be added as its own additive step.
- Tests: `/tmp/hv-pglite-lab/verify-0011-0012.mjs` — 9/9 PASS (see §6).

## 4. Security risks (unresolved)

- **R1 (critical, open until 0011 applied):** `create_group_chat(uuid[], text)`
  is client-executable and enforces no SQLite privacy or blocks.
- **R2 (high):** 0009 uses `profiles.is_private`, a stale copy of the canonical
  SQLite flag. Its participant check is therefore not authoritative.
- **R3 (medium, pre-existing):** `handle_new_user()` is SECURITY DEFINER with
  `search_path = public` (not `''`). Not client-callable (trigger only), but the
  search_path is not hardened. Recommend a future additive `alter function ...
  set search_path = ''` after the body is verified to use only schema-qualified
  names. Not changed here (historical migration, may be applied).
- **R4 (medium):** 0008 has a quoting defect that prevents parsing. It is
  superseded and must not be applied.
- **R5:** `create_group_chat_trusted` trusts its caller's `p_creator_id`. This is
  acceptable only because it is granted to service_role alone. Any future grant
  to a client role would let a browser impersonate any creator.

## 5. Aggregation architecture (Phase C)

Principles applied: SQLite canonical for follows/blocks/privacy; Supabase
canonical for chats/members/messages; no duplicate social-graph tables; no
unauthorized aggregation of private data; no fabricated values.

| Domain | Status | Decision |
|---|---|---|
| Messaging unread counts | **Implemented as candidate 0012** (view) | Only domain with a real product need and a Supabase-canonical source |
| Messaging: conversation participant count | Derivable from `chat_members` | Ordinary query; no RPC needed |
| Messaging: message totals / last-message | Derivable | Ordinary query with `max(created_at)`; defer until a caller exists |
| Social counts (followers/following/posts/comments/reactions) | **Source is SQLite**, not Supabase | Do NOT build in Supabase. Compute in backend SQLite (`COUNT`) |
| Feed/trending | SQLite posts/comments | Backend-side; no Supabase function |
| Media upload counts / owner storage | Supabase `storage.objects` | Deferred: no caller; `0007` is REJECTED and must not be used as a base |
| Analytics DAU/WAU/MAU, retention | No event source exists | **BLOCKED**: no activity event table; fabricating would violate the rules |
| Academy progress/scores | No Supabase schema found in migrations | **NOT IMPLEMENTED**: no source table |
| Notifications unread | SQLite (`/notifications/unread`) | Backend-side; already served |

Not built, deliberately: any SQL function that merely wraps `COUNT`. Any
aggregate over another user's private profile or messages. Any analytics table
without a real event source.

## 6. Test evidence (scratch PostgreSQL 17 via PGlite)

Commands run from `/tmp/hv-pglite-lab`:

- `node run-chain.mjs 0001,...,0009` → 0008 FAIL (parse), others PASS.
- `node run-chain.mjs 0001,...,0009,0010` → 0009 and 0010 PASS.
- `node privcheck.mjs` → grant matrix as in §1.
- `node verify-0011-0012.mjs` → **SUMMARY: 9 passed, 0 failed**:
  - 0011: authenticated cannot execute client group RPC — PASS
  - 0011: anon cannot execute client group RPC — PASS
  - 0011: service_role can execute trusted RPC — PASS
  - 0011: authenticated cannot execute trusted RPC — PASS
  - 0012: unread excludes caller's own messages — PASS
  - 0012: read marker honoured — PASS
  - 0012: non-member sees no unread rows — PASS
  - 0012: soft-deleted messages excluded — PASS
  - 0012: anon has no SELECT on view — PASS

Limits of this evidence: PGlite is PostgreSQL 17 but **not Supabase**. The
`auth`, `storage`, and `realtime` schemas are stubs. The Supabase `auth.uid()`
is emulated through a session setting. These results prove the SQL logic and
privileges; they do **not** prove remote Supabase parity, Realtime delivery, or
the production RLS state.

## 7. Migration status

| File | Status |
|---|---|
| 0004 | DEFERRED — excluded |
| 0007 | REJECTED — never apply |
| 0008 | Superseded; **does not parse** on PG17 — do not apply |
| 0009 | CANDIDATE, not approved; conflicts with 0010 — do not apply |
| 0010 | CANDIDATE, not approved; correct trusted model |
| 0011 | NEW CANDIDATE, not approved; closes C3 |
| 0012 | NEW CANDIDATE, not approved; unread view |

Remote Supabase state for every file: **UNVERIFIED**. No remote migration applied.
