# HYPERVERSA — Social Graph Reconciliation

Status legend: EXISTING · PARTIALLY IMPLEMENTED · PROPOSED · MISSING · UNVERIFIED · BLOCKED

Last reviewed: 2026-12-29. Branch `integration/mixer-completion`.

## 1. Canonical source of truth (DECIDED)

**The SQLite Sequelize graph is canonical for follow, block and account privacy.**

| Relationship | Canonical store | Writers (verified) | Readers (verified) |
|---|---|---|---|
| Follow / follow request / approval | SQLite `Follows` (`from`, `to`, `approved`) | `backend/src/follow/follow.service.js` (`createRequest`, `updateRequest`, destroy paths) | `findPublicProfile`, `getRelationshipStatus`, `filterPrivateAccountData`, `canMessageUser`, `getProfileCounts` |
| Block | SQLite `Blocks` (`blockerId`, `blockedId`) | `backend/src/follow/block.service.js` (`create`, `destroy`); follow cascade on block | `isBlockedEitherWay`, `canMessageUser`, `chatBlocking.js`, `getBlockedUserIds` |
| Private account flag | SQLite `Users.isAccountPrivate` | `AccountService.changePrivacy` (`PATCH /account/privacy`) | `findPublicProfile`, `canMessageUser`, `filterPrivateAccountData` |
| Identity bridge | SQLite `Users.supabase_id` (UUID ↔ legacy id) | `IdentityService` (provision / link) | `resolveSupabaseUser`, `chatBlocking.js` |

Evidence: no code writes Supabase `follow`, `block`, or `profiles.is_private`. The only Supabase client in the backend is `lib/supabaseStorage.js` (storage).

## 2. Migration 0009 assessment (revised candidate; still NOT SAFE TO APPLY)

Files `0008_group_chats.sql` and `0009_group_chat_hardening.sql` are **untracked** in git. They have never been applied to any environment (see `git status`). They are drafts.

The 0009 draft was revised after this assessment. The revised file:
- no longer creates or reads Supabase `follow`/`block` (it would have false negatives/positives against the empty unsynchronized tables);
- replaces the global `group_signature` uniqueness with a per-creator client idempotency key (`(created_by, group_idempotency_key)`), allowing multiple legitimate groups with the same members;
- rejects private participants on `profiles.is_private` and validates the requester's profile, with generic errors for missing/private participants.

Remaining blocker: `public.profiles.is_private` is **never written by the app**; the canonical flag is backend SQLite `Users.isAccountPrivate`. The Supabase column is a stale copy, so an RPC reading it cannot make a safe privacy decision (a stale `false` would admit a private user). Block enforcement is also not applied. See the additional defect below and §6.

| Question | Answer (evidence) |
|---|---|
| 1. Are follow/block written to `public.follow` / `public.block` by the app? | **No.** Zero references in frontend or backend. The revised 0009 no longer creates or reads them. |
| 2. Synchronized with SQLite or Supabase? | **No sync exists.** Both tables would start empty. |
| 3. Can an approved SQLite follower be treated as a non-follower? | **Addressed in the revised 0009** by not consulting `public.follow`. The separate remaining issue is `is_private` being stale (below). |
| 4. Can a blocked user be added because the block table is empty? | **Not addressed in the revised 0009** — block is not enforced at creation. This matches `create_direct_chat`, but it is a known gap, not a claimed guarantee. |
| 5. Appropriate RLS and write permissions on the new tables? | **No.** 0009 adds no `follow`/`block` tables and therefore has no RLS gap for them; it only adds a nullable column/index and replaces the RPC. |
| 6. Can ordinary users modify other users' relationships? | **Cannot be ruled out** for the old draft's tables; the revised 0009 no longer creates them. |
| 7. Does `group_signature` allow multiple legitimate groups with the same members? | **Addressed in the revised 0009** by removing the signature column/index and using a per-creator idempotency key. |
| 8. Does concurrent creation return the correct existing conversation? | **Addressed in the revised 0009** via `ON CONFLICT` on `(created_by, key)` plus a member-set verification before returning. |

**Verdict: 0009 must still not be applied.** Its remaining authorization decision (`is_private`) reads a stale copy of the canonical privacy flag, and there is no block enforcement. The revised file is the intended shape for a future implementation, not a safe migration today.

Additional defect: `public.profiles.is_private` (added in 0005) is never written by the application. The SQLite `isAccountPrivate` flag is the real setting, so the Supabase privacy column is a stale copy. This also affects Supabase profile reads/RLS, not only group creation.

## 3. Frontend group call (DISABLED PENDING BACKEND ROUTE)

The previous `startGroupChat` in `frontend/src/components/PersistentChatWorkspace.tsx` called `supabase.rpc("create_group_chat", …)` directly. The backend has no group-creation route, so the RPC was the only authorization path — and it was the unsafe 0008/0009 path above. The component now opens a member picker but shows an explicit pending notice and disables creation: the RPC cannot enforce the canonical follow/block/privacy graph, and `profiles.is_private` is stale. Re-enable only after a backend route (or trusted mirror) exists.

## 4. Group idempotency (IMPLEMENTED IN CANDIDATE 0009, NOT APPLIED)

The product must allow multiple legitimate named groups with the same participants. A global `group_signature` uniqueness constraint is **rejected** because it prevents this and has no product justification in the directive.

Implemented in the revised candidate 0009 (not applied): idempotency keyed on a **client-supplied request id per creation attempt**, stored with the creating user in `(created_by, group_idempotency_key)`. Repeated submissions of the same attempt return the same chat after verifying the member set; a new attempt with identical members creates a new group.

## 5. Status

| Item | Status |
|---|---|
| Canonical graph chosen (SQLite) | DECIDED, evidence in §1 |
| Migration 0009 safety | NOT SAFE — revised candidate, not applied; frontend disabled pending a backend route/trusted mirror |
| RLS on Supabase `follow`/`block` | N/A in revised 0009 (tables no longer created); old draft had none |
| Supabase ↔ SQLite relationship sync | MISSING (and not needed if SQLite stays canonical) |
| `profiles.is_private` sync | MISSING — stale copy of SQLite `isAccountPrivate`; blocks safe RPC authorization |
| Backend group-creation authority | MISSING (named-group work deferred per directive) |
| Idempotency via request id | IMPLEMENTED in candidate 0009, not applied |
| Live database verification (Postgres / Supabase RLS) | BLOCKED — no disposable Supabase/Postgres environment |

## 6. Required before named groups

1. Decide whether group creation is a backend route (reads SQLite follow/block/privacy through the existing `isBlockedEitherWay` and `canMessageUser` checks) or a Supabase RPC that receives an authorization decision from the backend. The backend route is the recommended option because it reuses the verified canonical checks.
2. Replace 0009's authorization with that path, or remove the group RPC from the frontend (currently disabled). Resolve the stale `profiles.is_private` copy or stop reading it.
3. Add pgTAP coverage for the approved-follow/block matrix once the trusted source exists; the current candidate test covers idempotency, validation, and fail-closed missing/private behavior only against the stale column.
4. Do not apply 0008/0009 until a disposable Supabase environment verifies RLS and the authorization matrix.
5. Owner approval is required for any remote migration.
