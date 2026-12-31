# HYPERVERSA — Group Chat Trusted Integration Contract

Owner: CodeGPT (database). Implementation: Kilo (backend endpoint, after GPT
acceptance). Final acceptance: GPT.

Status: PROPOSED for enablement. The backend `POST /groups` endpoint is
IMPLEMENTED and covered by 20/20 backend integration tests (SQLite authorization,
idempotency, SQLSTATE mapping, route mounting). The frontend client is prepared
but the control remains DISABLED. Nothing is approved for production or for
enabling group creation until 0010/0011 are applied to a real environment and the
trusted function/privileges are independently verified by GPT.

## 1. Architecture decision (approved by GPT)

- SQLite is canonical for follows, follow approvals, blocks and legacy identity.
- Supabase is canonical for chats, memberships, messages and Realtime.
- The Supabase group RPC does NOT read `public.follow` or `public.block`.
- The browser may NOT create groups directly. Creation runs only through the
  trusted backend, which calls the RPC with the `service_role` key.
- No global uniqueness on group participants. Idempotency is creator-scoped.

## 2. Trust boundary

```
Browser ──(Supabase JWT, legacy HTTP)──▶ Backend (trusted)
              │  1. verify JWT, resolve identity
              │  2. validate participants in SQLite
       │  3. call RPC with service_role
              ▼
                Supabase Postgres
                create_group_chat_trusted(...)
```

The browser never sends a creator identity that the backend trusts. The backend
derives the creator from the verified token.

## 3. Identity

| Value | Source | Trusted? |
|---|---|---|
| Requester Supabase UUID | Verified Supabase JWT `sub`, mapped via `Users.supabase_id` | Yes |
| Requester legacy SQLite id | `Users.id` where `supabase_id` = requester UUID | Yes (internal only, never sent to Supabase) |
| Participant Supabase UUIDs | Client input, **re-validated** per §5 | Only after validation |
| Participant legacy ids | Resolved from `Users.supabase_id` for each participant | Yes (internal only) |

Rules:
- A UUID is never coerced to an integer, and an integer is never sent to Supabase.
- The client-supplied list is treated as untrusted until every element passes §5.

## 4. Request (browser → backend)

`POST /groups` (new endpoint; path is PROPOSED)

```json
{
  "participantIds": ["<supabase-uuid>", "..."],
  "name": "optional, <= 80 chars",
  "idempotencyKey": "client-generated, 8..128 chars"
}
```

- The requester is NOT taken from the body. It comes from the verified token.
- The requester may or may not be listed in `participantIds`; the backend adds
  it if missing, then de-duplicates.
- Reject if `participantIds` (after de-duplication) has fewer than 2 members
  other than requester-only, or more than an agreed maximum (PROPOSED: 50).

## 5. Backend validation (mandatory, before the RPC)

For each distinct participant `P` other than the requester `R`:

1. `P` resolves to exactly one `Users` row via `supabase_id`. Missing mapping
   or duplicate mapping → reject the whole request (fail closed).
2. `Users.isSigninAllowed` is true and the row is not soft-deleted. Otherwise reject.
3. Blocks in either direction, checked in SQLite (`Blocks` with `blockerId` /
   `blockedId`, both orders). Any block → reject.
4. Visibility: `P` is public, OR `R` has an **approved** follow of `P` in SQLite
   (`Follows` with `from = R.legacy`, `to = P.legacy`, `approved = true`).
   Otherwise reject.

Error on any failure: a single generic `400`/`403` with no detail that reveals
which participant failed or whether a block exists (avoid existence and block
oracles). Use a stable error code, e.g. `group_participant_unavailable`.

## 6. RPC call (backend → Supabase, service_role only)

```
select chat_id, created, member_count
from public.create_group_chat_trusted(
  p_creator_id      := <requester supabase uuid>,
  p_member_ids      := <distinct uuid array including requester>,
  p_idempotency_key := <client key>,
  p_name            := <trimmed name or null>
);
```

The backend must:
- Call with the service-role client only, server-side. The key is never sent to
  the browser and never logged.
- Pass the requester UUID derived from the token, never from the body.
- Map Postgres error codes:

| SQLSTATE | Meaning | HTTP |
|---|---|---|
| `22023` | Structural invalid input | 400 |
| `42501` | Replay by a user no longer a member | 403 |
| other | Unexpected | 503 (generic message) |

## 7. Response

Success `201` when `created = true`, `200` when `created = false` (replay):

```json
{ "chatId": "<uuid>", "created": true, "memberCount": <int> }
```

`memberCount` is the persisted `chat_members` row count returned by the RPC
(the SQL contract returns `member_count`); it is a count, not a member list and
not a legacy id. The implementation returns it; the contract example is updated
to match the actual response shape.

## 8. Idempotency semantics

- Scope: `(created_by, idempotency_key)`. Same creator and key → same chat.
- Different creators may reuse a key without collision.
- Two groups with identical members and different keys are distinct chats
  (no global member-set uniqueness).
- Concurrent identical requests: the unique index on `(created_by, idempotency_key)`
  guarantees one chat row. The second insert fails on the index; the function's
  replay path is re-entered by the retry at the backend (PROPOSED: backend retries
  once on unique violation `23505`). Verification: BLOCKED until a Postgres runs it.

## 9. Atomicity

Chat row and all member rows are written inside one function invocation, which
is one transaction. A failure anywhere rolls back the chat and every member.

## 10. Direct messages

Unchanged. `create_direct_chat` is not modified. Direct chats have `kind` NULL
and `idempotency_key` NULL, so they are unaffected by the new unique index.

## 11. Authorization of reads and sends

Unchanged. Membership is enforced by RLS through `is_chat_member(chat_id)` on
`chats`, `chat_members` and `messages`. Group members get access only through
their `chat_members` rows, which the trusted RPC writes.

## 12. Migration dependencies

- 0010 depends on 0002 (`chats`, `chat_members`, `messages`), 0003 (membership
  RLS, `is_chat_member`) and 0005 (privacy). It does NOT depend on 0008/0009
  for correctness.
- 0008 and 0009 are untracked drafts. 0009 is currently a CANDIDATE, explicitly marked
  not approved for apply. Its file defines `create_group_chat(uuid[], text)` with
  `group_idempotency_key`, and grants it to `authenticated`.
- 0010 as written does NOT neutralize that function. Its revoke targets the
  one-argument `create_group_chat(uuid[])`, which 0009 has already removed. The live
  client-callable function is therefore left executable. This is conflict C3 in
  `HYPERVERSA_MIGRATION_STATUS.md`, and it is a defect in 0010, not a design choice.
- 0009 and 0010 define two idempotency columns (C1) and two RPCs (C2). They are not
  currently compatible and must not be applied together without consolidation.
- **0011** (`0011_group_chat_client_revoke.sql`) closes C3: it revokes both
  `create_group_chat(uuid[], text)` and `create_group_chat(uuid[])` from `public`,
  `anon` and `authenticated`, and grants `create_group_chat_trusted` to `service_role`
  only. 0011 must be applied together with 0010; applying 0010 alone leaves the
  two-argument `create_group_chat` executable by clients. 0011 is itself a candidate
  and not approved for remote application.
- Remote application of 0008, 0009 and 0010: UNVERIFIED.

## 13. Required tests

| Test | Layer | Status |
|---|---|---|
| Trusted RPC executable by service_role only | pgTAP (`0010_group_chat_trusted_creation.test.sql`) | BLOCKED (no Postgres) |
| Atomic membership creation | pgTAP | BLOCKED |
| Repeated request returns same chat, `created=false` | pgTAP | BLOCKED |
| Two groups with identical members are distinct | pgTAP | BLOCKED |
| Creator-scoped idempotency | pgTAP | BLOCKED |
| Structural validation (<2 members, creator absent, short key) | pgTAP | BLOCKED |
| Direct chat still works | pgTAP | BLOCKED |
| Approved follower / unapproved / blocks both ways / missing mapping | Backend (SQLite) | PROPOSED for Kilo |
| Browser cannot call RPC directly | pgTAP privilege check | BLOCKED |
| Concurrent identical requests | Postgres, two sessions | BLOCKED |

## 14. Blockers

- **Resolved (Kilo):** the backend `/groups` endpoint is implemented and tested
  (20/20 integration tests, including real route-table mounting and the
  token-derived creator). The frontend client is prepared (`api.ts createGroup`
  + a disabled wired handler); no direct frontend Supabase group RPC is used.
- **Remaining BLOCKED:** no local PostgreSQL/Docker and no authorized remote Supabase
  access. Every pgTAP check and the 0011/0012 PGlite evidence (logic verified in a
  scratch PG17 lab, not Supabase) does not prove Supabase parity or applied state.
- **Requires GPT acceptance:** apply 0010 (trusted RPC) and 0011 (client revoke)
  in an approved environment, independently verify the function/privileges, and
  record acceptance. Only then may the frontend control be enabled. 0011/0012 are
  candidates, not applied.
