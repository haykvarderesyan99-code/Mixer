# Mixer Identity Architecture

**Contract ID:** M1-IDENTITY-CONTRACT (Phase 1)
**Status:** Accepted for Phase 1 implementation (2026-12-18)
**Owners:** Backend + Frontend (single change stream; review is self-review, see §12)

This document is the canonical identity contract for Mixer during the
Supabase migration window. Any code touching authentication, user identity,
session state, Socket.IO authorization, or the Supabase UUID ↔ legacy SQLite
`Users.id` mapping MUST conform to the rules here. If implementation and this
document disagree, the document wins until an explicit decision is recorded in
§11.

---

## 1. Identity model

There are exactly two identity representations in the system, with one of them
canonical:

| Term | Value | Status |
|---|---|---|
| **Canonical identity** (`supabaseUserId`) | Supabase `auth.users.id` UUID (v4) | **The only authentication identity.** |
| **Legacy identity** (`legacyUserId`) | SQLite `Users.id` positive integer | Internal compatibility key for legacy Sequelize tables. **Never a credential.** |

Authentication always proves the **canonical identity**. The legacy integer is
derived from it server-side through the `Users.supabase_id` mapping and is
never accepted from a client as proof of identity.

Authoritative sources:

- Canonical credentials/claims: Supabase Auth (access token JWT).
- Canonical profile data (new tables): Supabase `profiles`, `chats`,
  `chat_members`, `messages` (RLS-protected).
- Legacy data: SQLite `Users` (+ the 8 dependent tables in
  `backend/data/database.sqlite`).

## 2. Credential rules

1. **One credential type: the Supabase access token.** Every authenticated
   request (REST and Socket.IO handshake) carries a Supabase Auth access token.
   It is verified server-side (`backend/middlewares/supabaseAuthentication.js`):
   signature (JWKS RS256/ES256 or HS256 with `SUPABASE_JWT_SECRET`), issuer
   `<SUPABASE_URL>/auth/v1`, `aud=authenticated`, `role=authenticated`, UUID
   `sub`, not expired.
2. **Legacy HS256 application JWTs are decommissioned.** The backend no longer
   mints these credentials, and neither REST nor Socket.IO accepts them.
   `JWT_SECRET` is not required by the application. HS256 remains supported
   only for Supabase access tokens when explicitly configured through
   `SUPABASE_JWT_SECRET`.
   - Decision D3: `POST /auth/supabase-provision` returns no legacy `token`.
   - Legacy password signin/signup routes and their token middleware are
     removed; account linking remains available with a Supabase session plus
     the proven legacy password.
3. **Bearer transport only.** No tokens in query strings, cookies, or bodies.
   Tokens are never logged.
4. **Verification failures are closed.** Missing/malformed token → 401;
   invalid/expired token → 401; JWKS/verification unavailable → 503. Failures
   emit `mixer.security` events as already implemented.

## 3. Supabase UUID ↔ legacy numeric mapping

Schema (already applied additively, idempotent runner
`backend/migrations/run-supabase-identity-migration.js`):

- `Users.supabase_id VARCHAR(255) NULL`
- unique index `users_supabase_id_idx` on `Users(supabase_id)`
  (SQLite allows multiple NULLs → all legacy unmapped users remain valid)

Mapping rules — all implemented in `backend/src/auth/identity.service.js`:

1. **Read path (canonical → legacy):** `resolveSupabaseUser(uuid)` returns the
   `Users` row with `supabase_id = uuid` or `null`. Soft-deleted rows are not
   returned (Sequelize paranoid default). No row → request is rejected with
   `403 identity_not_provisioned` for legacy resources. We do **not**
   auto-create a mapping inside a request handler except through the explicit
   provisioning endpoint (§5).
2. **Read path (legacy → canonical):**
   `resolveSupabaseUserFromLegacy(int)` returns the mapped `Users` row only if
   `supabase_id` is a well-formed UUID; otherwise `null`. Used by socket
   auth and linking.
3. **Provisioning (`createSupabaseMappedUser`):** idempotent, race-safe,
   creates a **new** `Users` row with `password = ""` when the UUID is not
   mapped. On username collision it picks a collision-free generated username.
   **It never links to an existing legacy user.**
4. **Linking (`linkSupabaseToLegacy`):** only user-initiated with both
   identities proven (§6). Refuses to overwrite a `supabase_id` already set on
   a different row or a legacy row already mapped to a different UUID.
   Transactional where the driver supports it.
5. **Unlinking (`unlinkSupabase`):** refused if the legacy row has no legacy
   password (would lock the account out).
6. **No email/username matching exists or may be added.** The SQLite `Users`
   table has no email column and `supabase_id` is the only join key.
7. **Preservation:** all 11 existing `Users` rows (`mapped=0`) MUST remain
   byte-for-byte unchanged by migration. Migrations are additive, repeatable,
   tested on a temp copy only (§9).

## 4. REST API authentication contract

Two middleware classes after Phase 1:

| Middleware | Proof required | Populates | Used by |
|---|---|---|---|
| `requireSupabaseUser` (existing, `middlewares/supabaseAuthentication.js`) | Supabase bearer only | `req.user = { id: uuid }`, `req.supabaseClaims` | `/ai`, `/calls`, `/auth/supabase-provision`, new link routes |
| `requireLinkedSupabaseUser` (new, `middlewares/identityAuthentication.js`) | Supabase bearer **plus** existing `Users` mapping | `req.supabaseUserId`, `req.supabaseClaims`, `req.user` = legacy `Users` record (numeric `id`) | legacy routers: `/posts`, `/posts/:postId/comments`, `/follow`, `/chats`, `/account`, `/auth/user` |

`requireLinkedSupabaseUser` semantics:

- 401 for missing/invalid Bearer (same as `requireSupabaseUser`, same security
  events).
- 503 if verification infrastructure is unavailable.
- **403 `identity_not_provisioned`** when the Supabase token is valid but no
  `Users` row is mapped to that UUID (soft-deleted included). It does NOT
  auto-provision.
- On success sets `req.user` to the legacy `Users` model instance so existing
  controllers/validators using `req.user.id` (numeric) keep working without
  change.

Routers listed above are rewired at the provider level (`init.middlewares`
binding) — controller/validator code is untouched in Phase 1.

## 5. Provisioning flow (frontend ↔ backend)

1. Frontend authenticates directly with Supabase (`signUp` /
   `signInWithPassword`). Supabase session is the single source of truth for
   "am I signed in".
2. On a signed-in session, frontend calls `POST /auth/supabase-provision`
   with `Authorization: Bearer <supabase access_token>`.
3. Backend verifies the token, then `createSupabaseMappedUser(uuid, metadata)`
   — idempotent create-or-get — and replies
   `200 { userId, supabaseId, created }`. **No legacy JWT is returned** (D3).
4. Frontend keeps `legacyProvisioningStatus` (`idle | provisioning | ready |
   failed`) and resolves the numeric id only for display/compat; all further
   REST/Socket calls use the Supabase access token.
5. All axios REST calls attach `Authorization: Bearer <current supabase
   access_token>`; Socket.IO handshake `auth.token` = the same access token
   (refreshed by Supabase client on token refresh → socket reconnect).

## 6. Explicit legacy account linking (new in Phase 1)

Purpose: let a returning legacy user (one of the 11 unmapped rows) attach
their legacy SQLite account to a Supabase identity they just proved.

**Procedure (the only permitted one):**

1. User is signed in with Supabase (proves canonical identity).
2. User proves possession of the legacy account by submitting the legacy
   username + password to `POST /auth/link` (rate-limited by `authLimiter`).
3. Server: verifies Supabase bearer; looks up legacy user **by username**;
   verifies password with bcrypt (`authService.checkPassword`); rejects if
   the legacy row already has a `supabase_id` (409), if the Supabase UUID is
   already mapped here to the same row (idempotent 200), or passwords mismatch
   (401). Then calls `identityService.linkSupabaseToLegacy(legacyUserId, uuid)`
   which re-checks both uniqueness directions inside a transaction.
4. `POST /auth/unlink` (Supabase bearer): resolves the caller's mapped legacy
   row and calls `unlinkSupabase(legacyUserId)` → 409 if the row has no legacy
   password.

**Placeholder re-link rule (D5a, implemented in
`IdentityService.transferSupabaseMappingFromPlaceholder`):** the frontend
provisions a placeholder `Users` row on first sign-in. When such a user then
proves a legacy account via `/auth/link`, the UUID's mapping may be moved from
its auto-provisioned placeholder (which by construction has an empty legacy
password) to the proven legacy row inside one transaction. A legacy row that
is already mapped, or a placeholder that has a legacy password, is never
re-pointed. This is the only permitted change of an existing mapping and it
never transfers a legacy row's mapping to a different UUID.

**Forbidden:** linking by matching email, matching username, matching
firstName/lastName, any cookie/local-storage hint, admin bulk-link, or any
automatic join during signup/signin/provision.

**Unresolved decisions / risk notes:**
- A Supabase-only user has `Users.password = ""`; only the explicit linking
  flow can grant access to an existing legacy account.
- Linking an account gives the Supabase identity access to all legacy SQLite
  data of that numeric row (posts, follows, chats). This is the intended
  migration path but must be documented to users in the UI copy (Phase 2).

## 7. Socket.IO authentication and room authorization

Handshake (`backend/lib/socketAuth.js`):

- `verifySocketToken` accepts only a verified Supabase access token and returns
  `{ userId: uuid, authType: "supabase" }`. Legacy application HS256 tokens
  fail the handshake regardless of whether `SUPABASE_URL` is configured.
- `socket.data.userId` and `socket.data.resolvedUserId` are the canonical
  Supabase UUID; `socket.data.authType` is always `"supabase"`; the Supabase
  access token is retained only in server memory for RLS-scoped membership
  authorization.
- Room authorization (`socketRoomAuthorization.js`) calls
  `chatGateway.isMember({ chatId, userId, accessToken })` against Supabase
  REST with the **user's own access token** (RLS enforced). Only authenticated
  Supabase sockets can pass room authorization; no numeric legacy credential
  or server-derived token can substitute. The frontend MUST therefore always
  connect with the Supabase access token.

## 8. Frontend session contract

- `AuthProvider` (`frontend/src/lib/auth.tsx`) owns the only session state:
  `session`, `user`, `loading`, `configured`, `legacyProvisioningStatus`,
  `signOut`. It no longer exposes `legacyToken` (D3).
- `loading` stays `true` until the initial `getSession()` resolves; UI that
  gates on `session` must also wait for `loading` (App.tsx guard).
- `api.ts` axios instance installs a request interceptor that reads the
  current Supabase session and sets `Authorization: Bearer <access_token>`
  (and refreshes on 401 response once).
- `useSocket` receives the Supabase access token (from
  `session.access_token`), not a legacy token.
- Sign-out clears Supabase session locally and server-side; provisioning state
  is reset; no token remains in memory.

## 9. Migration and operational safety rules

- `backend/migrations/0001_supabase_identity.sql` is **not** raw-rerunnable;
  the JS runner (`applySupabaseIdentityMigration`) is the supported entry and
  is idempotent. Startup calls the JS runner for SQLite file databases.
- Never run the migration against the production SQLite file without explicit
  approval; tests copy to `os.tmpdir()`.
- Never delete, truncate, or "recreate" the SQLite DB.
- No `git reset --hard`, `git clean`, destructive or force-checkout commands.
- No commit/push/deploy without owner approval.

## 10. Threat model notes (Phase 1 scope)

- Stolen legacy application HS256 token: cannot authenticate REST or Socket.IO.
- Forged `sub` UUID: blocked by JWT signature + issuer + audience checks.
- Unmapped Supabase user trying legacy REST: 403 (no implicit row creation).
- Username squatting during provisioning: collision → generated username, no
  link to the existing row.
- Legacy account takeover via linking: requires bcrypt password knowledge of
  the legacy row + a Supabase session; one mapping per UUID and per legacy row
  enforced by the unique index and transactional check.

## 11. Decision log

| ID | Decision | Rationale | Status |
|---|---|---|---|
| D1 | Supabase UUID is the sole canonical identity. | Supabase Auth is the only issuer; it is required for RLS on new tables. | Accepted |
| D2 | Numeric `Users.id` is an internal key derived server-side via `supabase_id`. | Legacy tables need integer FKs; client must not assert it. | Accepted |
| D3 | `/auth/supabase-provision` returns no legacy JWT; frontend stops storing `legacyToken`. | Removes the second bearer credential and the parallel auth path. | Accepted |
| D4 | Legacy REST routers use a Supabase-bearer middleware that resolves the mapped `Users` row; unmapped → 403. | Keeps controllers unchanged, kills legacy JWT acceptance. | Accepted |
| D5 | Linking only via `POST /auth/link` with Supabase session + legacy password. | Satisfies "both identities proven"; no auto-link. | Accepted |
| D5a | A UUID's own mapping may move from an auto-provisioned placeholder (empty password) to a proven legacy row; never onto a populated account. | Frontend provisioning runs before linking; a placeholder would otherwise block returning legacy users. | Accepted |
| D6 | Socket.IO accepts only Supabase access tokens; legacy application JWTs are rejected during handshake. | A legacy credential cannot provide the user-scoped access token required by Supabase RLS; rejecting it outright prevents a credential bridge and reduces authentication ambiguity. | Accepted in Phase 2A |
| D7 | Socket `data.userId` is always the Supabase UUID. | One identity shape for authorization code. | Accepted |
| D8 | `requireSupabaseUser` stays for Supabase-native routers (`/ai`, `/calls`); new `requireLinkedSupabaseUser` for legacy routers. | Different needs (UUID vs numeric), explicit naming. | Accepted |

## 12. Review note

No independent model review was performed for this contract: the available
subagent topology in this environment does not expose a verifiably distinct
model, and this document was authored and self-reviewed in the same session.
The evidence table in `docs/AI_TASKBOARD.md` records what was verified.

## 13. Evidence baseline (before Phase 1 edits)

- `npm --prefix backend test`: 59 tests — 57 passed, 2 skipped (opt-in
  `MIXER_SOCKET_TRANSPORT_TEST`), 0 failed (2026-12-18).
- SQLite `Users`: 11 rows, `mapped=0`, `supabase_id` column + unique index
  present (read-only inspection, Phase 0).
- Code inspection: `socketAuth.js` sets `socket.data.userId = result.userId`
  (numeric) in the legacy branch; `socketRoomAuthorization.js` requires
  `accessToken`; `auth.router.js` returns `token` from
  `/supabase-provision`; `api.ts` has no auth interceptor; `auth.tsx` stores
  `legacyToken` unused.
