# Mixer Repository Audit

**Audit date:** 2026-12-17  
**Branch inspected:** `feature/mixer-integration-audit`  
**Scope:** Current source, configuration, migrations, tests, CI and project commands. This is a source audit plus local test/build checks. No production database or infrastructure was changed. A read-only Vercel project inspection returned 403 before project details were available.

The worktree already contained extensive uncommitted changes, including source, dependency manifests, documentation, tests, and untracked files. Those changes were preserved. `backend/.env` exists locally but is not tracked; its contents were not manually inspected or disclosed. The test process loads environment configuration through dotenv but logs no values. Existing documentation records that a prior version was present in Git history, so credential rotation/history handling remain release concerns.

## Executive summary

Mixer has a functioning frontend shell, legacy Express/Sequelize features, Supabase client/schema foundations, backend AI endpoints, Socket.IO handlers, upload validation, and local CI checks. The repository is **not evidence of a complete or production-ready social platform**: key dashboard experiences are local/demo state, the application has split identity/data paths, and deployed database state is unknown. The checked-in migrations and pgTAP suites have now been exercised against a fresh local disposable Supabase/PostgreSQL stack. Some local fail-open and false-success behaviors were corrected in this implementation pass; remaining gaps are recorded below.

### What exists

- React/TypeScript/Vite frontend with login/signup, dashboard, profile, settings, favorites, Academy, AI Lab, About and not-found pages.
- Express backend with legacy SQLite/Sequelize auth, account, follow, post, comment and chat modules; AI and call-token routes are also present.
- Supabase Auth client integration and migrations `0001`–`0005` for profiles, chats, messages, chat authorization, AI conversations/usage and profile privacy.
- Socket.IO DM and call-signaling handlers; server-side DeepSeek adapter; GIPHY client integration.
- Image upload MIME allowlist, file-signature verification, a 10 MiB/one-file limit, request-size limits, Helmet, CORS allowlisting and rate limiters.
- Backend unit tests, frontend type/build/lint checks and GitHub Actions CI.

### What is incomplete

- **Identity and persistence:** Supabase is the documented canonical direction, while many backend modules still use SQLite and legacy JWTs. Authenticated 1:1 conversations use Supabase profile search, the `create_direct_chat` RPC and RLS-protected message inserts/reads; a Realtime insert subscription is wired in source. A loopback API integration test verifies persistence, membership isolation and private-profile RPC behavior, while live Realtime event delivery remains UNVERIFIED. Contacts, posts, stories and AI history remain browser-local demo data and are hidden from the authenticated dashboard.
- **Database:** Migrations `0001`–`0005` were applied to a fresh disposable local Supabase/PostgreSQL stack; after the privacy-aware RPC was added to `0005`, that migration was reapplied to the local stack and all four pgTAP suites passed (49 assertions). This does not verify any deployed database or unknown live policies.
- **AI:** DeepSeek is the only implemented provider adapter. The Anthropic SDK dependency does not establish an Anthropic integration. AI persistence, streaming, provider routing and authoritative usage accounting are not connected end to end.
- **Calls:** TURN/LiveKit token-issuance source exists, but provider configuration and real-network calls are unverified. The frontend does not use these token endpoints.
- **Media:** The legacy backend writes uploads to local disk and serves public `/uploads` URLs. Supabase avatar/media owner-folder policies pass local read/upload/update pgTAP checks and loopback Storage API owner/delete checks, but durable retention is unset and chat participants have no shared-media authorization contract; chat attachments are not a verified end-to-end flow.
- **Platform breadth:** Search is limited to user search/local filtering. Communities, productivity, recommendations, universal search, push notifications, developer integrations and analytics are not complete services.
- **Operations:** No verified production hosting, live monitoring, managed storage, rollback, restore test or deployed environment was established by this audit.

### What is mocked or local-only

| Area | Evidence and status |
|---|---|
| Dashboard contacts, posts, stories and AI history | `frontend/src/App.tsx` seeds example data and persists state in `localStorage`; these remain visible only in local demo mode and are not server persistence. |
| AI Lab | `frontend/pages/bots.tsx` creates a deterministic preview string rather than calling the AI API. The separate assistant panel does call the backend. |
| Account changes | Password change and deletion routes are disabled with explicit 501 responses; an email-change endpoint is not registered. These operations remain unavailable. |
| Profile/settings preferences | Several profile, privacy, block-list and settings values are browser-local; they are not a cross-device account service. |
| Calls | `CallPanel` can show a local media preview/demo state; that does not prove remote call signaling or connectivity. |
| Communities/groups | Dashboard cards and creation affordances exist, but no corresponding persistent community/group backend module is present. |

### What is broken or release-blocking

1. **Private-profile filter — PASS in local checks.** On a follow-status check failure, `backend/middlewares/privacy.js` returns 503 instead of the original profile. Regression tests cover failure, non-follower redaction and approved-follower visibility. Migration `0005` and its privacy pgTAP assertions passed on a fresh disposable local Supabase/PostgreSQL stack. Deployed database enforcement remains UNVERIFIED.
2. **Call integration — PARTIAL.** Socket.IO now accepts verified Supabase access tokens and legacy JWTs only when they resolve to a valid Supabase UUID mapping. The local transport test passes with a membership stub. External Supabase membership, TURN/LiveKit configuration and end-to-end media calls remain unverified; the frontend does not use the token endpoints.
3. **Account actions remain unavailable, but no longer claim success.** Password-change and deletion routes now return 501 before their former mutating validators can run. Controller tests verify explicit responses; route-registration regression coverage confirms those validators are not in the route chain. Their old validator source files remain unreferenced and must not be reconnected without removing their side effects. No email-change route is registered.
4. **Migration state is unknown outside this workspace.** Fresh application of migrations `0001`–`0005` passes on the disposable local stack. `0002` creates interim policies that `0003` tightens; the chat-select policy now follows creation of `chat_members` so a fresh application succeeds. Re-running `0002` has guarded publication-membership checks; explicit replay of the full file passed against the already-migrated disposable `exact-source` database inside a transaction that was rolled back. Deployed migration state remains unknown. No production migration was applied.
5. **Identity and data paths remain split.** Legacy REST modules still use SQLite numeric identities while Supabase auth/chat uses UUID identities. Socket.IO resolves to Supabase UUIDs and uses the Supabase chat gateway, but end-to-end migration and cutover are incomplete.

## Security checklist

| Control | Audit result |
|---|---|
| RLS on Supabase application tables | **PASS in disposable local verification:** all four checked-in pgTAP suites passed (49 assertions) against local Supabase/PostgreSQL after migrations `0001`–`0005` and the updated `0005` privacy-aware RPC. Coverage includes chat authorization, AI isolation, profile privacy and storage-object owner/read/upload/update rules. Loopback Storage and Chat API integration tests verify owner deletion, cross-user denial, message persistence, member reads, non-member denial and private-profile chat creation rules. Cleanup is best-effort. Deployed RLS and unknown live policies remain UNVERIFIED. |
| RLS privacy semantics | **PASS in disposable local verification:** migration `0005_profile_privacy.sql` adds `profiles.is_private`, replaces the broad authenticated profile-select policy and replaces the definer chat-creation RPC so private profile IDs cannot start new conversations. Existing conversation members can reopen a conversation, and the RPC does not restore removed memberships. pgTAP and the loopback API test verify owner/public reads, denial of unrelated private-profile reads, no profile-read bypass through chat membership and these RPC rules. Deployed policy state remains UNVERIFIED. The legacy Express middleware also fails closed on follow-check errors. `profiles` has no user-delete policy. |
| Chat RLS migration sequence | Application of `0001`–`0005` and reapplication of updated `0005` passed on local disposable Supabase. The `0006` file is a storage test, not a migration. `0002` retains interim policies that `0003` replaces; `0002` publication additions guard existing Realtime membership, and full migration replay passed inside a rolled-back transaction on the disposable local database. `0004` isolates AI rows by owner, but clients may insert their own `ai_usage` values, so those rows are not authoritative for billing/financial accounting. Remote migration state is unknown. |
| Socket.IO membership | **Source plus local transport test:** the server verifies Supabase JWTs or mapped legacy JWTs; protected DM/call operations check Supabase UUID membership, and recipients are rechecked before delivery. The separate Socket.IO transport test passes over a real local Socket.IO transport using a stub authorization gateway; live Supabase membership and deployed database RLS are UNVERIFIED. |
| Server-side secrets | **Mostly correct in source:** `JWT_SECRET`, `SUPABASE_JWT_SECRET` and `DEEPSEEK_API_KEY` are read server-side. Frontend variables include the Supabase publishable key, GIPHY key, API URL and logo URL; these are browser-visible and must not be treated as secrets. No provider secret was found in frontend source. A local `backend/.env` exists but was not manually inspected; the test process loaded environment configuration through dotenv without logging values. Rotate any credential with historical exposure. |
| Upload validation | **Implemented, with storage/access caveat:** image MIME allowlist plus file-signature check, one file, 10 MiB limit, random file names and 413/415 responses. Files are stored on local disk and served from public `/uploads`; this is not private or durable media storage. The checks cover images, not the broader video/audio/file feature vision. |
| CORS | **PASS in focused source tests:** configured application origins remain allowed; production rejects loopback origins even if explicitly listed, while development permits them. The Express and Socket.IO servers share the policy. Deployed origin configuration remains UNVERIFIED. |
| Rate limits | **Partial:** global API 120/min per IP (health excluded), auth 20/15 min, AI 20/min per user, call-token routes 30/min per user, Socket.IO DM sends 20/10 sec per socket, and `accountLimiter` (10/15 min) is now attached to account mutations. The default limiter store is in-memory, and proxy behavior is not configured/verified for production. |
| Privacy/account lifecycle | **Incomplete:** password changes and account deletion are explicitly unavailable (501), not implemented. Data export/deletion are not established. Profile privacy passes disposable local pgTAP checks; deployed policy state remains UNVERIFIED. |
| CI/supply chain | **Partial:** CI runs tests, TypeScript, lint, build, a Vercel static-output config check and Gitleaks. npm audit steps use `continue-on-error`, so findings do not fail CI; GitHub Actions use version tags rather than immutable commit SHAs. Current production-dependency audit: root and frontend have 0 vulnerabilities; backend audit exits 1 with 1 high `tar` finding. The resolved backend chain is `sqlite3@6.0.1` → `tar@7.5.24`, `node-gyp@12.4.0` → `tar@7.5.24`, and `sequelize@6.37.8` → overridden `uuid@11.1.1`. The Sequelize-scoped UUID override retains the CommonJS `v1` and `v4` API used by Sequelize; the backend suite passes with that resolved package. The resolved `sqlite3@6.0.1` and `node-gyp@12.4.0` chain uses `tar@7.5.24`, inside the audited vulnerable range through 8.0.1. Current registry metadata still lists `sqlite3@6.0.1` as latest; it directly depends on `tar@^7.5.10`, and its install script invokes `prebuild-install -r napi || node-gyp rebuild`. Its installed `deps/extract.js` calls `tar.extract({ sync: true })`. `node-gyp@13.2.0` is available and moves its own tar dependency to 8.0.2, but its engines require Node `^22.22.2 || ^24.15.0 || >=26.0.0`; CI currently uses Node 20, and the SQLite package still has the direct tar 7.x dependency and old sync API. The official node-tar v8 documentation identifies v8 as a new API and uses `extractSync()` for synchronous extraction. `npm audit fix --dry-run --omit=dev` proposed zero added/changed packages; it did not change the manifests or lockfile. A tar 8 override therefore remains unapplied pending a compatible SQLite release or a separately verified migration of the SQLite install path and CI runtime. npm's forced UUID remediation would have proposed a Sequelize downgrade; the tested scoped override addresses that advisory without changing Sequelize. The tar finding remains unresolved. |

## Tests, build and run commands

### Previously recorded checks

- `npm test` — **passed after local fixes**: 20 backend tests plus backend syntax checks, frontend TypeScript build/production build and ESLint.
- `cd frontend && npx tsc --noEmit` — **passed**.
- `npm audit --omit=dev --audit-level=low` — **passed**: 0 production dependency advisories at audit time. Backend equivalent now reports **1 high tar advisory** and exits nonzero; the two moderate UUID/Sequelize findings were removed by a scoped override and verified with installed UUID 11.1.1 plus the backend suite. The tar finding remains documented above.
- After the local privacy/account fixes, `npm --prefix backend test` — **passed**: 20 tests, including private-profile failure/redaction cases, 501 response cases and route registration checks.
- An independent read-only code review caught that the existing password/delete validators mutated data before the new 501 responses. Those validators were removed from the routes and provider; regression coverage now checks the registered route middleware. The reviewer made no edits.
- The earlier audit did not run database/RLS tests. Docker was used for disposable local Supabase/PostgreSQL verification; no remote database credentials or production database were used. The Vercel project API returned 403, so deployment configuration and topology remain UNVERIFIED.
- No browser/E2E, live Supabase, provider, email, TURN/LiveKit or production deployment test was performed.

### Repository commands

| Command | Effect |
|---|---|
| `npm install` | Install root workspace tooling. |
| `npm run dev` | Run backend and frontend concurrently. |
| `npm run backend:dev` | Run backend `node --watch index.js`. |
| `npm run frontend:dev` | Run Vite development server. |
| `npm test` | Backend tests/syntax checks, frontend production build and lint. |
| `npm run build` / `npm run lint` | Frontend build / ESLint. |
| `npm --prefix backend start` | Run `node index.js`; startup initializes/syncs the local Sequelize database. |
| `npm --prefix backend test` | Backend unit tests and syntax checks. |
| `npm --prefix frontend run dev` | Vite development server. |
| `npm --prefix frontend run build` | TypeScript project build and Vite production build. |
| `npm --prefix frontend run lint` | ESLint. |
| `npm --prefix frontend run preview` | Preview the built frontend. |
| `MIXER_STORAGE_API_TEST=1 node --test supabase/tests/storage_api.integration.test.mjs` | Opt-in loopback-only Supabase Storage API authorization test; requires `MIXER_SUPABASE_URL`, `MIXER_SUPABASE_ANON_KEY`, and `MIXER_SUPABASE_SERVICE_ROLE_KEY` in the environment. |
| `MIXER_CHAT_API_TEST=1 node --test supabase/tests/chat_api.integration.test.mjs` | Opt-in loopback-only Supabase Chat API authorization and persistence test; requires disposable local Supabase credentials. |
| `cd frontend && npx tsc --noEmit` | Standalone frontend typecheck; passed in this audit. |

The backend binds to `127.0.0.1` and uses local SQLite/disk uploads; starting it is a local-development check, not evidence of production readiness. CI is defined in `.github/workflows/mixer-ci.yml`. No frontend unit-test script or browser E2E suite is configured.

## Audit disposition

Do not treat UI presence, package presence, token-minting code or unapplied SQL as a verified feature. The fail-open profile response and false-success account responses were addressed locally. RLS execution, full identity cutover and credential-history concerns remain. See [ROADMAP.md](./ROADMAP.md) for the dependency-ordered work and current blockers. No production changes were made.

## P2 remediation evidence

The independent P2 call-room finding was remediated in source by centralizing recipient authorization and pruning revoked sockets before `call:peer-joined`, call signaling, and DM delivery. Focused unit tests now pass for revoked-peer removal and revoked-sender fail-closed signaling.

Real HTTP/unix-socket provisioning integration passes against isolated SQLite for Supabase HS256 verification, concurrent mapping, idempotency, invalid/expired token rejection, legacy JWT issuance, and access through the actual legacy REST middleware.

The real Socket.IO transport test is intentionally skipped by default and requires `MIXER_SOCKET_TRANSPORT_TEST=1`. It passed when enabled in this reconciliation using a stub membership gateway. Supabase-backed membership remains unverified in that transport test; disposable local pgTAP results are recorded separately below, and deployed RLS remains unverified.

Legacy chat version read/write endpoints now require validated positive chat IDs and numeric SQLite membership. Malformed IDs, non-members, and membership lookup failures have focused fail-closed regression tests.

**P2 acceptance status:** Local P2 identity, REST provisioning, SQLite migration/concurrency, call-room revocation, and Socket.IO transport/auth-middleware tests now **PASS** locally (57 unit/integration tests + 2 opt-in real Socket.IO transport tests; 15 tests in `backend/test/identity.test.js`). Deployed Supabase RLS/live membership, remote migration state, and the backend `tar` dependency advisory remain **UNVERIFIED / BLOCKED** outside this workspace.

**Foundation reconciliation:** The call join acknowledgement is emitted only after successful membership authorization and room join; unauthorized sockets receive no `call:joined`. The enabled real transport test passed and verifies an authorized first participant receives the acknowledgement without another participant already present. Migration `0005_profile_privacy.sql` targets the existing `public.profiles` table and replaces its broad authenticated select policy; disposable pgTAP tests verify owner/public reads, denial of unrelated private-profile reads, and no privacy bypass through chat membership. The authentication regression test restores `JWT_SECRET` in `finally`, including when assertions throw. Deployed RLS remains UNVERIFIED.

**Foundation batch verification (2026-12-16):** `npm --prefix backend test` — **PASS**, exit 0 (49 passed, 1 default-skipped transport test; 50 total), including production/development CORS policy tests. Separate enabled Socket.IO transport run — **PASS**, exit 0 (1 test); it verifies an unauthorized call join receives no acknowledgement and the first authorized participant receives `call:joined` after room join. `cd frontend && npx tsc --noEmit` — **PASS**, exit 0. `cd frontend && npm run lint` — **PASS**, exit 0. `cd frontend && npm run build` — **PASS**, exit 0. Authentication regression coverage confirms `JWT_SECRET` restoration in `finally`. Four pgTAP suites — **PASS**, exit 0 (49 assertions) on disposable local Supabase/PostgreSQL. The loopback Chat API integration — **PASS**, exit 0 (1 test) for persistent 1:1 message flow, membership denial and profile privacy. The separate loopback Storage API integration — **PASS**, exit 0 (1 test). These are local database/API results only; deployed RLS remains **UNVERIFIED**. Vercel project inspection is **BLOCKED** by API 403. No production migration was applied.

**Static Vercel preparation (2026-12-17):** Added root `vercel.json` to install root and frontend dependencies from separate lockfiles, run the existing root build, publish `frontend/dist`, and route SPA deep links to `/index.html`. The exact two-package `npm ci` sequence and root build both **PASS** in a clean temporary source copy (`/tmp/mixer-vercel-clean-build.KYFXUe`); root/frontend installs and frontend build all completed from lockfiles, with no shared `node_modules`. JSON config validation also **PASS**. CI now checks the configured install/build/output/rewrite values and confirms the built `frontend/dist/index.html` exists. A lockfile-only frontend semver update resolved the moderate dev-tree advisory; full and production-only frontend audits now report 0 vulnerabilities. Root production audit also reports 0; backend production audit now has one high tar finding after the scoped Sequelize UUID override passed backend tests. This does not verify that the connected Vercel project uses the repository root, nor preview routing, environment variables, the backend API, or persistent Socket.IO hosting; project inspection remains **BLOCKED** by team-scope 403.

**Disposable Supabase re-verification (2026-12-17):** Docker Desktop and the existing `exact-source` local Supabase stack were restarted. All four pgTAP suites passed again (49 assertions total; exit 0). The authenticated loopback Chat API and Storage API integrations each passed (1 test, exit 0), including message persistence, member/non-member authorization, profile privacy, object owner access and cross-user denial. The generated local anon/service-role tokens were kept inside the test process and not printed. These are disposable local results; deployed policy state remains **UNVERIFIED**. Docker Desktop also auto-started other existing local Supabase stacks; no stack data was changed outside the tests' transaction/cleanup behavior.

**Aggregate repository verification (2026-12-17):** `npm test` **PASS**, exit 0, on the current dependency tree: backend suite 49 passed/1 optional transport skipped, frontend TypeScript build and Vite production build passed, and ESLint passed. The separate real transport test also passes when opted in (1 test). This is local verification; CI has not yet run for the uncommitted worktree, and the dependency audit blocker remains.

**Clean backend install verification (2026-12-17):** The package script allowlist now names `sqlite3@6.0.1`, matching the lockfile instead of stale `sqlite3@5.1.7`. A fresh temporary backend copy installed with `npm ci`, ran `npm test` (**PASS**, 49 passed/1 optional transport skipped), and authenticated to SQLite (**PASS**). npm no longer warns that the SQLite install script is unapproved; optional `@scarf/scarf` and backend dev `esbuild` scripts remain blocked by the allowlist. The install reports the known high `tar` advisory.

**Backend dependency cleanup (2026-12-17):** Replaced the bare `crypto` import in `auth.provider.js` with Node's explicit `node:crypto` built-in and removed the deprecated `crypto@1.0.1` package. Source search confirms no remaining bare imports of the npm package. A fresh temporary backend copy (`/tmp/mixer-backend-no-crypto.R3xLMw`) passed `npm ci`, backend tests (49 passed/1 optional transport skipped), and direct auth-provider import. The backend production audit remains blocked by the unrelated high `tar` advisory.

**Unused dependency cleanup (2026-12-17):** Removed backend dependencies `uniqid` and `@anthropic-ai/sdk` after source search found no imports; the only remaining queried package imports are active `nodemailer` and `zod` usages. Backend tests pass (49 passed/1 optional transport skipped), and `git diff --check` passes. The backend audit still reports the high `tar` finding.

**Full clean CI sequence (2026-12-17):** In `/tmp/mixer-full-clean-ci.iEYN2U`, copied source and lockfiles without `.env`, SQLite data, generated directories, `.git`, or shared `node_modules`; ran root/backend/frontend `npm ci`, backend tests, frontend typecheck/lint/build, and the Vercel output check. Entire sequence **PASS**, exit 0. Backend suite was 49 passed/1 optional transport skipped. Backend install reports the known high `tar` advisory; frontend install and build pass. This local result exercises the same verification commands as the checked-in workflow but is not a remote GitHub Actions result.

**Historical secret scan (2026-12-17):** Gitleaks v8.30.0 scanned all 86 reachable local commits and reported 18 redacted `generic-api-key` matches. Seven are potentially real historical `JWT_SECRET` values in `backend/.env`; seven are an abbreviated JWT documentation fixture in `backend/src/auth/auth.docs.yaml`; four are placeholder values in `AGENTS.md`. A source-only scratch-copy scan reported only the abbreviated JWT documentation fixture. Secret rotation/active credential status and remote-history cleanup remain **UNVERIFIED** and owner-controlled. See [SECURITY_CREDENTIAL_FINDINGS.md](./docs/SECURITY_CREDENTIAL_FINDINGS.md).

**Foundation reconciliation rerun (2026-12-17):** Backend tests **PASS**, exit 0 (49 passed, 1 optional transport skipped); separate enabled Socket.IO transport test **PASS**, exit 0 (1 passed); frontend typecheck, lint, and build **PASS**, each exit 0. All four pgTAP suites **PASS**, exit 0 (49 assertions: chat authorization 11, AI conversations 20, profile privacy 8, Storage 10) against the already-migrated disposable local `exact-source` Supabase/PostgreSQL stack. Each suite completed its rollback transaction. Migration `0002` replay **PASS**, exit 0, against that post-migration schema inside a transaction followed by `ROLLBACK`; no production database was accessed. Deployed RLS remains **UNVERIFIED**. Command logs are in `/tmp/mixer-reconcile-*.log`.
