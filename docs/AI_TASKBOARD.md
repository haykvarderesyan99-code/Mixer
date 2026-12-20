# Mixer AI Taskboard

## Phase 2C — Legacy auth dead-code removal + spoofing regression (2026-12-20)

| Workstream / Gate | Status | Evidence & Verified Findings | Blockers / Notes |
|---|---|---|---|
| **P2-DEADCODE** Reference-verified legacy auth cleanup | **IMPLEMENTED; TESTED** | Verified zero references before deleting: `src/auth/validators/{forgot-password,reset-password,verify}.validator.js`, `src/auth/pipes/signup.pipe.js`, `src/auth/crypto.service.js` (OTP) had no live consumers; empty `pipes/` dir removed. `AuthService` narrowed to `foundByUsername`+`checkPassword` (account linking) and `findUser` (`/auth/user`); removed `createUser`, `hashPassword`, OTP methods, `cryptoService` dependency. `auth.provider.js` updated; syntax check on all backend JS passes. | Legacy account `otp`/`isSigninAllowed` columns retained in schema (data preservation; no destructive migration). |
| **P2-SPOOF** Client-identity-spoofing regression | **IMPLEMENTED; PASSING** | New test in `backend/test/identityContract.test.js`: forged legacy ids in header/body/params are ignored — identity comes only from the verified Supabase token; invalid token + forged id → 401 fail-closed. Full suite: `MIXER_SOCKET_TRANSPORT_TEST=1 npm --prefix backend test` = **63 passed, 0 failed** (2026-12-20). | — |
| **P2-RLS** Remote RLS state | **UNVERIFIED (BLOCKED)** | Local pgTAP suites (49 assertions) previously passed on disposable stack per ROADMAP; deployed Supabase policy state remains unverified — CLI/credentials not available in this shell. | Owner-controlled. Do not claim verified. |
| **P2-CLEANUP** Placeholder cleanup policy | **IMPLEMENTED (dry-run first); NOT EXECUTED against real data** | `backend/migrations/cleanup-orphaned-placeholders.js` + `placeholderCleanup.test.js` (dry-run default, dependency-aware, `--apply` gate). | Requires owner approval before any real run. |

### Phase 2C files changed

- Deleted: `backend/src/auth/validators/forgot-password.validator.js`, `backend/src/auth/validators/reset-password.validator.js`, `backend/src/auth/validators/verify.validator.js`, `backend/src/auth/pipes/signup.pipe.js` (+ empty `pipes/` dir), `backend/src/auth/crypto.service.js`
- Modified: `backend/src/auth/auth.service.js` (narrowed surface), `backend/src/auth/auth.provider.js` (constructor + imports), `backend/test/identityContract.test.js` (+1 spoofing regression test), `docs/AI_TASKBOARD.md`, `docs/MIXER_MASTER_IMPLEMENTATION_REPORT.md`

## Phase 2B — Frontend legacy-account linking (2026-12-19)

| Workstream / Gate | Status | Evidence & Verified Findings | Blockers / Notes |
|---|---|---|---|
| **P0-LINK-API** Authenticated link/unlink REST client | **IMPLEMENTED; TESTED VIA SUITE** | `frontend/src/api.ts`: `linkLegacyAccount`, `unlinkLegacyAccount`, typed `LinkResult`/`UnlinkResult`, typed conflict/invalid-credential error classes; requests ride the existing Supabase bearer interceptor. | Live backend round-trip not exercised (no running Supabase env); contract-level coverage lives in `backend/test/identityContract.test.js`. |
| **P0-LINK-UI** Settings account-link panel | **IMPLEMENTED; BUILD VERIFIED** | New `frontend/src/components/AccountLinkPanel.tsx` mounted on `frontend/pages/settings.tsx` (replacing the non-functional “Enable 2FA” card). Shows link form when unlinked, unlink action when linked (`legacyUserId` + `legacyProvisioningStatus` from `useAuth`), explicit disclosure that linking grants access to legacy data, busy/disabled states, and 401/409/other error messages. `npm run lint` and `npm run build` (tsc + vite) passed. | End-to-end click-through against a live backend not yet performed. |
| **P0-REGRESSION** Backend suite after frontend change | **PASS** | `MIXER_SOCKET_TRANSPORT_TEST=1 npm --prefix backend test`: 62 tests, 62 passed, 0 failed (2026-12-19). | — |

### Phase 2B files changed

- New: `frontend/src/components/AccountLinkPanel.tsx`
- Modified: `frontend/src/api.ts`, `frontend/pages/settings.tsx`, `docs/AI_TASKBOARD.md`,
  `docs/MIXER_MASTER_IMPLEMENTATION_REPORT.md`

**Next:** browser-level verification of the linking flow (AuthGate → settings → link/unlink), then continue with remote Supabase/RLS evidence, notifications, and realtime polish. No commit, push, deployment, production migration, cleanup, reset, or backup deletion was performed.

## Phase 2A — Authentication credential decommissioning (2026-12-18)

| Workstream / Gate | Status | Evidence & Verified Findings | Blockers / Notes |
|---|---|---|---|
| **P0-LEGACY-AUTH** Remove application HS256 auth pathway | **IMPLEMENTED; VERIFIED** | In this working tree, legacy auth middleware/JWT service and password signup/signin controller, router bindings, and validators are removed. Socket.IO validates only Supabase access tokens and no longer falls back to `JWT_SECRET`; backend startup no longer requires or generates `JWT_SECRET`; OpenAPI no longer advertises legacy signup/signin. `MIXER_SOCKET_TRANSPORT_TEST=1 npm --prefix backend test` passed all 62 tests, including actual HTTP and Socket.IO transport coverage. | Legacy password remains only for explicit account-link proof. Historical SQLite users preserved; no cleanup or migration was run. |
| **P0-SOCKET-AUTH** REST and Socket.IO legacy credential rejection | **PASS** | REST integration rejected app HS256 bearer while test process had no `JWT_SECRET`; actual Socket.IO tests rejected both mapped and unmapped legacy tokens while valid Supabase-authenticated DM/call flows remained functional. | Supabase HS256 access tokens supported only with `SUPABASE_JWT_SECRET`. |
| **P0-ROOT-CHECKS** Root test/lint/build | **PASS AFTER FIX** | `npm run test` passed backend tests and frontend `tsc`/Vite build but found two pre-existing ESLint `no-unused-expressions` violations in the Axios token interceptor; after targeted correction, `npm run lint && npm run build` passed. | Root `npm run test` was not rerun after lint correction; constituent backend test, lint, and build checks passed independently. |
| **P0-IDENTITY** Account mapping and placeholder protections | **PRESERVED / PRIOR TESTS PASS** | Existing link/unlink flow and dry-run-first placeholder cleanup remain unchanged. Identity, linking, and `placeholderCleanup.test.js` passed in backend suite. | Do not apply cleanup to current or production database. Remote Supabase/RLS remains unverified. |

### Phase 2A files changed

- Modified: `backend/lib/socketAuth.js`, `backend/index.js`, `backend/test/socketAuth.test.js`,
  `backend/test/socketTransport.test.js`, `backend/test/identity.test.js`,
  `backend/test/restProvisioning.test.js`, `backend/.env.example`,
  `backend/docs/openapi.yaml`, `docs/IDENTITY_ARCHITECTURE.md`, `docs/AI_TASKBOARD.md`.
- Existing working-tree deletions preserved: `backend/middlewares/authentication.js`,
  `backend/src/auth/jwt.service.js`, and legacy signin/signup validators.

**Next:** finish frontend legacy-account linking UX end-to-end, then continue messaging/calling, remote RLS evidence, and deployment-readiness work. Full session record: `docs/MIXER_MASTER_IMPLEMENTATION_REPORT.md`. No commit, push, deployment, production migration, cleanup, reset, or backup deletion was performed.

## Phase 0 Discovery & Baseline Registry (2026-12-18)

| Workstream / Gate | Status | Evidence & Verified Findings | Blockers / Notes |
|---|---|---|---|
| **P0-AGENTS** Agent topology & discovery | **VERIFIED** | Primary (`self`, Gemini 4 Hydrogen (High)) + 2 read-only `research` reviewers (`29592fc4`, `d169224a`) completed backend and frontend discovery reports; `browser` and `image-generator` idle; no active `/swarm`. | None |
| **P0-DB-BASELINE** SQLite read-only inspection | **VERIFIED** | `/Users/amalya/Mixer/backend/data/database.sqlite` inspected read-only via `sqlite3 -readonly`: 9 app tables (`Users`, `Follows`, `Posts`, `PostReactions`, `Comments`, `CommentReactions`, `Chats`, `Members`, `Messages`); `Users` has 11 rows (`mapped_users: 0`, `unmapped_users: 11`, `soft_deleted_users: 0`), `supabase_id VARCHAR(255)` nullable, and `users_supabase_id_idx` unique index; all other 8 tables have 0 rows. | Earlier root `node -e 'import("sqlite3")'` failed (`ERR_MODULE_NOT_FOUND`) because `sqlite3` is installed in `backend/node_modules/`, not root `node_modules/`. |
| **P0-GIT-STATE** Branch, diff & backups | **VERIFIED** | Branch `feature/mixer-integration-audit` (`12bc263`); 72 modified tracked files; untracked artifacts/tests/backups preserved (`backend/index.js.{bak,current,fixed,working}` SHA-256 `2c96a7ac...`; current `backend/index.js` SHA-256 `35bcf97e...`). | Do not reset/clean worktree; 11 untracked backend test files & `node_modules` edits present. |
| **P0-MIGRATION-SAFETY** Identity migration check | **VERIFIED (NOT EXECUTED)** | `backend/migrations/0001_supabase_identity.sql` is **not** raw-rerunnable (`ALTER TABLE Users ADD COLUMN` fails if column exists). `backend/migrations/run-supabase-identity-migration.js` (`applySupabaseIdentityMigration`) **is** idempotent/safe to rerun once `Users` exists via `PRAGMA table_info(Users)`. | Requires existing `Users` table; do not execute against production. |
| **P0-BACKEND-DISCOVERY** Backend auth/socket/REST audit | **VERIFIED** | `npm --prefix backend test`: 57 passed, 2 skipped (`MIXER_SOCKET_TRANSPORT_TEST` opt-in), 0 failed. `IdentityService`, `createSupabaseProvisionRouter`, `createSocketAuthMiddleware`, `socketRoomAuthorization`, `supabaseChatAccess`, and `requireSupabaseUser` vs `isAuthenticated` mapped. | Mapped legacy sockets have `accessToken = null` so Supabase room checks fail closed; `AccountService.findUser` uses `paranoid: false`; `User.isSigninAllowed` unenforced; no HTTP link/unlink routes. |
| **P0-FRONTEND-DISCOVERY** Frontend auth/UI/session audit | **VERIFIED** | `AuthProvider` calls `POST /auth/supabase-provision` on session changes and stores `legacyToken` in `AuthContext`. `PersistentChatWorkspace`, `CallPanel`, and `AIAssistantPanel` use Supabase `session.access_token` / `user.id`. | `legacyToken` is never consumed; `api.ts` legacy wrappers send no auth header; `CallPanel` hidden behind `!persistentChatEnabled` and tears down call on token refresh; `App.tsx` lacks `loading` guard before sign-in card. |
| **M1-IDENTITY-CONTRACT** Canonical contract cutover | **PHASE 1 + PHASE 2A IMPLEMENTED; FULL VERIFICATION PENDING** | `docs/IDENTITY_ARCHITECTURE.md` (D1–D8, D5a; D6 tightened in Phase 2A). Prior frontend bearer/session integration retained. Application-level HS256 issuance and Socket.IO acceptance decommissioned; `npm --prefix backend test` 62 tests — 60 passed, 2 opt-in skipped, 0 failed (2026-12-18). | External blockers unchanged (owner credential rotation, backend `tar` advisory, deployed Supabase RLS/CLI availability). Nothing committed/pushed/deployed; production SQLite untouched. |

## Phase 1 — Identity contract implementation (M1-IDENTITY-CONTRACT)

Contract: `docs/IDENTITY_ARCHITECTURE.md`. Decisions D1–D8, D5a. Review note:
self-review only (no verifiably independent model available in this environment).

| Step | Status | Evidence |
|---|---|---|
| Contract document | DONE | `docs/IDENTITY_ARCHITECTURE.md` (D1–D8, D5a) |
| D4 `requireLinkedSupabaseUser` + legacy routers | DONE | `backend/middlewares/identityAuthentication.js`; `createRequireSupabaseUser` factory; providers rewired: auth, post, chat, comment, follow, account |
| D3 `/auth/supabase-provision` returns no legacy JWT | DONE | `backend/src/auth/auth.router.js`; assertions in `restProvisioning.test.js` + D3 guard in `identityContract.test.js` |
| D5 `POST /auth/link` + `POST /auth/unlink` (+ D5a placeholder transfer) | DONE | `backend/src/auth/account-link.router.js`; `IdentityService.transferSupabaseMappingFromPlaceholder`; mounted in `authRouter` |
| D7 Socket `data.userId` canonical UUID | DONE; Phase 2A hardened | `backend/lib/socketAuth.js` accepts only Supabase access tokens; actual transport regression rejects legacy HS256 sockets |
| Frontend: drop `legacyToken`, bearer interceptor, loading guard | DONE | `auth-context.ts`, `auth.tsx`, `api.ts` (request + 401-refresh interceptors), `App.tsx`; `tsc --noEmit` exit 0, `vite build` exit 0 |
| New contract tests | DONE | `backend/test/identityContract.test.js` (4 tests) |
| Full backend suite | DONE | 63 tests — 61 passed, 2 skipped (`MIXER_SOCKET_TRANSPORT_TEST`), 0 failed |

### Changed-file inventory (Phase 1, uncommitted)

- New: `docs/IDENTITY_ARCHITECTURE.md`, `backend/middlewares/identityAuthentication.js`,
  `backend/src/auth/identity.provider.js`, `backend/src/auth/account-link.router.js`,
  `backend/test/identityContract.test.js`
- Modified: `backend/middlewares/supabaseAuthentication.js`, `backend/src/auth/identity.service.js`,
  `backend/src/auth/auth.router.js`, `backend/src/auth/auth.provider.js`,
  `backend/src/post/post.provider.js`, `backend/src/chat/chat.provider.js`,
  `backend/src/comment/comment.provider.js`, `backend/src/follow/follow.provider.js`,
  `backend/src/account/account.provider.js`, `backend/lib/socketAuth.js`,
  `backend/test/restProvisioning.test.js`, `backend/test/socketAuth.test.js`,
  `frontend/src/lib/auth-context.ts`, `frontend/src/lib/auth.tsx`, `frontend/src/api.ts`,
  `frontend/src/App.tsx`, `docs/AI_TASKBOARD.md`

### Unresolved risks / deferred items

- Legacy `POST /auth/signin` and `/auth/signup` remain mounted on `authRouter`; signin still
  mints an HS256 JWT, but no router accepts it any more. Remove in Phase 2.
- `AccountService.findUser` still uses `paranoid: false` (pre-existing).
- Legacy HS256 sockets connect but fail closed for Supabase rooms (intentional, D6).
- Placeholder rows orphaned by D5a re-link remain with `supabase_id = NULL`; cleanup policy in Phase 2.
- No live Supabase/remote integration test was run (no Supabase project in this shell).
- Nothing committed/pushed/deployed; production SQLite untouched.

**Next session resume point:** Phase 2 — remove legacy signin/signup + `middlewares/authentication.js`,
placeholder cleanup policy, Supabase RLS-aware integration tests.

## Repository reconciliation (Prior & Current Subsystem Status)

| Area | Status | Evidence |
|---|---|---|
| Backend AI route guard | PASS at unit level | Supabase bearer verification tests pass in `backend/test/supabaseAuthentication.test.js` |
| AI request validation | PASS at unit level | Bounded request tests pass in `backend/test/aiValidation.test.js` |
| DeepSeek provider | UNVERIFIED live | Source integration exists; no live provider key or network call was verified |
| Anthropic provider | UNVERIFIED / absent | No Anthropic provider implementation or package integration was found |
| AI persistence | LOCAL pgTAP ONLY / REMOTE UNVERIFIED | Migration `supabase/migrations/0004_ai_conversations.sql` & `0004` pgTAP passed locally on disposable Docker stack (`AUDIT.md`), remote state unknown |
| SSE streaming | UNVERIFIED | No SSE implementation or streaming test was found |
| Cancellation | UNVERIFIED | No provider cancellation implementation was found |

## Phase 0 evidence

- Backend unit and syntax suite (`npm --prefix backend test`): 59 tests total — 57 passed, 2 opt-in Socket.IO transport tests skipped, 0 failed (`node --check` passed).
- Read-only SQLite baseline (`sqlite3 -readonly backend/data/database.sqlite`): 11 legacy users (`0` mapped, `11` unmapped, `0` soft-deleted); `supabase_id` column and `users_supabase_id_idx` unique index present.
- `backend/.env`: untracked and present locally; contents not inspected or logged.
- Remaining external blockers: `supabase` CLI and `psql` unavailable in shell; deployed Supabase RLS/migration state unverified; backend `tar` high advisory (`sqlite3@6.0.1` / `node-gyp@12.4.0`); historical `backend/.env` credential rotation awaits owner approval.
