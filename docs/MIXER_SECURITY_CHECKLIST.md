# Mixer — Database & Security Audit Checklist

> **Implementation follow-up:** P0 source hardening is partial. `backend/.env` has been removed from the current branch and is ignored locally; its local copy is preserved, but the prior Git history still contains the secret-bearing revision. Rotate its JWT credential and follow the approved history-cleanup process before deployment. AI routes now require Supabase JWT verification, validate bounded requests, and have a per-user rate limit. Legacy Socket.IO room joins and relays check SQLite membership. Express request bodies and uploads are bounded; uploaded images are checked by file signature and served with a sandbox CSP. Four pgTAP suites passed in a disposable local Supabase/PostgreSQL environment (49 assertions); deployed RLS and live Supabase/JWKS integration remain unverified.
>
> The existing finding table records the source state before this follow-up. For current status, use this note and [IMPLEMENTATION_ROADMAP.md](./IMPLEMENTATION_ROADMAP.md). Frontend `npm audit` reports zero production vulnerabilities. Backend `npm audit` reports one remaining high `tar` advisory in the `sqlite3` native build chain; no unsafe override or major downgrade was applied. `.local-analysis/` is now explicitly excluded from Git.

> **Assessment Level:** Critical Infrastructure & Application Security  
> **Date:** November 12, 2026 (source re-validation)  
> **Auditors:** Senior Software Architect & Security Engineer  

> **Reconciliation update — 2026-12-17:** Gitleaks v8.30.0 was run locally with full redaction. It found 18 historical matches: seven potentially real historical `JWT_SECRET` values in `backend/.env`, seven abbreviated JWT documentation fixtures, and four documentation placeholders. Current-source scanning found only the JWT documentation fixture. Credential rotation and history cleanup remain owner-controlled. A clean temporary backend install loaded SQLite and passed 49 tests with one optional transport test skipped, but the backend audit still reports one high `tar` advisory. The project CI workflow is present and now has a blocking backend dependency audit gate. See [SECURITY_CREDENTIAL_FINDINGS.md](./SECURITY_CREDENTIAL_FINDINGS.md).

---

## 1. Vulnerability & Security Findings Summary

| ID | Category | Severity | Title & Description | Mitigation / Remediation |
|---|---|---|---|---|
| **SEC-01** | **Constrained Image Upload / Local Storage** | **MEDIUM** | Source now limits uploads to JPEG/PNG/WebP/GIF, checks file signatures, caps files at 10 MB, and assigns generated names. Files still use local disk and public `/uploads` URLs. | Move durable media to Supabase Storage with ownership/chat authorization and test rejected/mismatched file content. |
| **SEC-02** | **Legacy Realtime Identity Disconnect** | **HIGH** | Socket.IO still verifies the legacy local JWT and numeric `id`; the frontend sends Supabase access tokens, so its signaling connection is rejected for current Supabase users. Room joins/relays now check membership only for legacy SQLite identities. | Keep Socket.IO transitional and do not use it as the Supabase messaging transport. Replace it with the canonical Supabase Realtime path or implement a separately reviewed Supabase-token signaling boundary. |
| **SEC-03** | **Unimplemented Account Lifecycle** | **MEDIUM** | `AccountController.changeUserPassword` and `deleteAccount` now return explicit 501 responses and are not wired to mutating validators. | Implement real password hashing (`bcrypt` or Supabase `updateUser`) and proper soft/hard deletion with cascading constraints before enabling these routes. |
| **SEC-04** | **Unbounded Authenticated Search** | **LOW** | `/account/search/:text` is behind router-wide `isAuthenticated` (the earlier “unauthenticated” title was incorrect), but `findAllUsers()` has no result limit. | Add a bounded result limit and query-length validation if retaining this legacy route. |
| **SEC-05** | **Lack of CSRF Protection on Cookie Fallbacks** | **LOW** | While API predominantly uses Bearer headers, any future cookie-based auth requires explicit CSRF tokens or `SameSite: Strict`. | Ensure auth tokens remain strictly in HTTP authorization headers or secure `SameSite=Lax/Strict` cookies. |
| **SEC-06** | **Static Upload Directory Serving** | **MEDIUM** | `/uploads` remains public local static storage, but the route now sets a sandbox CSP and new uploads are restricted to signature-checked images. Existing files were not revalidated. | Move user media to authorization-controlled Supabase Storage and inspect/remove any unsafe legacy uploads before exposure. |
| **SEC-07** | **Rate Limit Scope** | **MEDIUM** | Global HTTP limit remains 120 requests/minute per IP. AI now requires Supabase auth and has a 20/minute per-user in-process limit; it is not distributed and does not account for tokens/cost. | Add shared/distributed limits and per-plan token/cost quotas before horizontal production scaling. |
| **SEC-08** | **Socket.IO Room Authorization** | **HIGH** | `dm:join`, call joins, and call relays now check membership in the legacy SQLite chat model; payload size and message rate are bounded. This transport still expects numeric legacy JWT identities and is not compatible with active Supabase UUID sessions. | Keep it transitional only; test negative event access, then replace it with the canonical Supabase Realtime messaging path. |
| **SEC-09** | **Historical Secret-Bearing Environment File** | **CRITICAL** | `backend/.env` was tracked and contains a `JWT_SECRET` key. It is removed from the current branch while the local file is preserved/ignored; the earlier commit remains in history. The value is intentionally omitted. | Rotate/revoke the credential in every environment where it may be used. Obtain owner approval for history cleanup; do not copy the value into logs or documentation. |
| **SEC-10** | **Supabase Chat Membership RLS** | **HIGH** | Migration `0002` now uses guarded replay and fail-closed fallback chat/message/media policies. Migration `0003_chat_authorization.sql` replaces them with non-recursive membership checks, a restricted direct-chat RPC, and column-limited read-marker updates. Local pgTAP passed; deployed state remains UNVERIFIED. | Verify in staging and inspect every live policy/grant before production migration. |
| **SEC-11** | **Private Media Read Scope** | **MEDIUM** | Migration `0002` fallback media reads are now limited to the caller's owner folder. Migration `0003_chat_authorization.sql` retains owner-folder media authorization and bucket limits; shared chat-member media remains unimplemented. | Implement shared-media authorization and signed URLs only after staged RLS tests pass. |
| **SEC-12** | **AI Gateway Authentication/Bounds** | **HIGH** | Both AI routes now require Supabase access-token verification, reject system/tool roles, bound prompt/history/body size, rate-limit per user, apply a timeout, and return generic provider errors. Unit tests cover local signed tokens; live JWKS/provider behavior is untested. | Configure and test staging Supabase signing, add shared quotas/token accounting, and verify authenticated/unauthenticated behavior end-to-end. |

---

## 2. Supabase PostgreSQL Schema & RLS Policy Review

### 2.1 Table: `public.profiles`
- **Schema:**
  - `id uuid primary key references auth.users(id) on delete cascade`
  - `username text unique`
  - `display_name text`
  - `avatar_url text`
  - `bio text`
  - `created_at timestamptz not null default now()`
  - `updated_at timestamptz not null default now()`
- **RLS Status:** **ENABLED**
- **Policies:**
  - `select`: `to authenticated using (true)` — **VALID** (any signed-in user can discover profiles).
  - `insert`: `to authenticated with check (auth.uid() = id)`   - **SECURE for row ownership** (user can only create their own profile).
  - `update`: `to authenticated using (auth.uid() = id) with check (auth.uid() = id)` — **SECURE** (user cannot edit someone else's profile).
- **Trigger:**
  - `handle_new_user()` is `security definer set search_path = public` — **SECURE** (avoids search_path hijacking). Automatically provisions profile on `auth.users` insert.

### 2.2 Table: `public.chats` (migration 0002 baseline; migration 0003 locally verified)
- **Schema:**
  - `id uuid primary key default gen_random_uuid()`
  - `created_by uuid references public.profiles(id) on delete set null`
  - `created_at timestamptz not null default now()`
- **RLS Status:** **ENABLED**
- **Migration 0002 policies:** `select` checks membership through `chat_members`; replay guards preserve migration 0003 policy state after `0003` is present. Standalone fallback membership/update/media policies are fail closed and do not permit self-addition.
- **Migration 0003:** adds canonical direct-chat participant columns, a uniqueness constraint, and the security-definer `create_direct_chat` RPC. Local disposable pgTAP passed; deployed PostgreSQL state remains UNVERIFIED.

### 2.3 Table: `public.chat_members`
- **Schema:**
  - `chat_id uuid references public.chats(id) on delete cascade`
  - `user_id uuid references public.profiles(id) on delete cascade`
  - `joined_at timestamptz not null default now()`
  - `last_read_at timestamptz`
  - `primary key (chat_id, user_id)`
- **RLS Status:** **ENABLED**
- **Migration 0002 policies:** standalone fallback creates no chat-member select, insert or update policy, so the table fails closed until migration `0003` installs `is_chat_member` and the restricted policies.
- **Migration 0003:** replaces reads with `is_chat_member`, removes direct membership insert privileges, and grants only `last_read_at` updates. Local pgTAP passed; deployed state remains UNVERIFIED.

### 2.4 Table: `public.messages`
- **Schema:**
  - `id uuid primary key default gen_random_uuid()`
  - `chat_id uuid not null references public.chats(id) on delete cascade`
  - `sender_id uuid not null references public.profiles(id) on delete cascade`
  - `content text not null check (length(content) > 0 and length(content) <= 4096)`
  - `reply_to_id uuid references public.messages(id) on delete set null`
  - `attachment_url text`
  - `attachment_type text check (attachment_type in ('image', 'video', 'audio', 'file', 'gif'))`
  - `created_at timestamptz not null default now()`
  - `updated_at timestamptz`
  - `deleted_at timestamptz`
- **RLS Status:** **ENABLED**
- **Migration 0002 policies:** fallback `select`/`insert` depend on membership; update and delete also require current membership.
- **Migration 0003:** replaces authorization with the membership helper and removes authenticated update/delete grants. Local pgTAP passed; deployed state remains UNVERIFIED.

### 2.5 Storage Buckets: `avatars` and `media`
- **RLS Status:** **ENABLED**
- **Migration 0002 policies:** fallback media reads are limited to the caller's owner folder.
- **Migration 0003:** retains owner-folder media authorization and adds bucket MIME/size limits. Shared chat-member media access remains unimplemented.

---

## 3. Data Integrity & Authorization Boundary Review

### 3.1 Duplicate Data Systems (Split-Brain Risk)

```
Supabase PostgreSQL                       Express SQLite
├── profiles (UUID)                      ├── Users (Integer ID)
├── chats (UUID)                         ├── Chats (Integer ID)
├── chat_members (UUID)                  ├── Members (Integer ID)
└── messages (UUID)                      ├── Messages (Integer ID)
                                         ├── Follows (Integer ID)
                                         ├── Posts (Integer ID)
                                         └── Comments (Integer ID)
```

**Risk Assessment:**
If the application continues dual writes, data consistency cannot be guaranteed. Transactions across SQLite and PostgreSQL are impossible. 

**Architectural Decision:**
1. **Target Canonical Data Store:** Supabase PostgreSQL.
2. **Transition Strategy:** Migrate remaining social models (`posts`, `comments`, `follows`, `stories`) into Supabase SQL migrations with RLS.
3. Express serves as stateless backend for rate-limited AI inference, server-side notification dispatches, and third-party webhook verification.

---

## 4. Session Security, Secrets & Hygiene

- **Secret Leakage Inspection:**
  - `backend/.env` was tracked and contained a `JWT_SECRET` key. It is removed from the current branch and ignored; the local working copy is preserved. The historical revision still exists. Its value is not reproduced.
  - No `frontend/.env.local` was found in the workspace; the checked-in Supabase publishable key is a placeholder.
  - Rotate the tracked credential and remove the file/history through the approved remediation process before deployment.
- **Client Origin Enforcement:**
  - `backend/index.js` checks configured origins, but when `CLIENT_ORIGIN` is absent it defaults to development hosts and accepts any `localhost`/`127.0.0.1` origin. Set an explicit production allowlist and do not treat the current local default as a production policy.
- **Payload Limits:**
  - `express.json({ limit: "1mb" })` and `express.urlencoded({ limit: "1mb", parameterLimit: 100 })` are active in `backend/index.js`; Socket.IO payloads are capped at 64 KB and image uploads at 10 MB.

## 5. Audit Limits

This is a static source/migration review, not a penetration test or a live PostgreSQL/RLS test. Backend unit/syntax tests and frontend build/lint/typecheck pass, but no authenticated live Supabase session, storage policy, Socket.IO session, upload flow, or provider integration was exercised. Validate the RLS findings with a disposable Supabase project and role-specific tests before release.

## 6. Phase 1 verification addendum — 2026-11-20

### Historical credential exposure

- The historical `backend/.env` revisions inspected contain a configured `JWT_SECRET` assignment; no other credential types were found in that file. Secret values were not displayed.
- The legacy key remains active in source: `/auth/signup` and `/auth/signin` issue JWTs, `/auth/user` verifies them, and the Socket.IO handshake verifies the same key. Legacy JWTs expire after one hour. Production secret-store configuration was not accessible, so production use is unknown.
- The current branch does not track `backend/.env`; `.gitignore` excludes it. The ignored local file was preserved.

Rotation checklist:

1. Inventory every development, staging, production, CI, and deployment secret store and identify all backend instances using the legacy auth or Socket.IO path.
2. Have the service owner determine whether the exposed value was deployed. Treat it as compromised regardless of that determination.
3. Generate a new independent high-entropy secret directly in the approved secret manager. Do not copy it into chat, tickets, source, or logs.
4. Coordinate a deployment so all instances use the same new value; mixed old/new instances can reject each other's tokens. Do not reuse the value as a Supabase signing secret.
5. Restart the affected API/socket instances and verify sign-in, protected `/auth/user`, and authorized socket connections. Confirm tokens signed with the old key are rejected.
6. Expect existing legacy sessions to be invalidated and require users to sign in again. Monitor authentication failures and retire the legacy JWT path when clients have migrated.

History-rewrite coordination:

- Rotation/revocation is required even if Git history is rewritten; rewriting does not invalidate a credential.
- Do not rewrite without explicit repository-owner approval. Coordinate a push freeze, a secured backup, the complete affected branch/tag/ref list, and a reviewed rewrite procedure.
- Rewriting changes commit IDs and can invalidate signatures, PR references, CI caches, and release links. Every contributor with an old clone must coordinate a re-clone or carefully managed ref replacement; forks, mirrors, and hosted caches may retain copies.
- No history rewrite or production rotation was performed.

### Backend dependency findings and isolated compatibility trial

Current branch baseline versions and the ten grouped npm audit findings:

| Finding | Installed package(s) | Severity | Chain / remediation |
|---|---|---|---|
| `tar` | 6.2.1 | Critical | `sqlite3@5.1.7` → `node-gyp@8.4.1` → `make-fetch-happen@9.1.0` → `cacache@15.3.0` → `tar@6.2.1`; npm reports vulnerable tar versions through 7.5.20. |
| `sqlite3` | 5.1.7 | High | Native install chain above; npm proposes `sqlite3@6.0.1` (major). |
| `node-gyp` | 8.4.1 | High | Vulnerable through 10.3.1, reached by `sqlite3`. |
| `make-fetch-happen` | 9.1.0 | High | Vulnerable range 7.1.1–14.0.0, reached by `node-gyp`. |
| `cacache` | 15.3.0 | High | Vulnerable range 14.0.0–18.0.4, reached through `make-fetch-happen` and affected `tar`. |
| `nodemailer` | 7.0.13 | High | Multiple SMTP parsing/injection, recipient-validation, resource-exhaustion, and transport advisories; npm's fixed candidate is `10.6.1` (major). |
| `sequelize` | 6.37.8 | Moderate | npm reports the issue through its `uuid` dependency. Its suggested `sequelize@3.30.0` is a major downgrade and was not used. |
| `uuid` | 8.3.2 | Moderate | Vulnerable below 11.1.1 for v3/v5/v6 calls with a supplied buffer. Sequelize's inspected code uses v1/v4 without a buffer. |
| `http-proxy-agent` | 4.0.1 | Low | Present under the old `make-fetch-happen` chain. |
| `@tootallnate/once` | 1.1.2 | Low | Present under `http-proxy-agent`; vulnerable below 2.0.1. |

Compatibility was tested in a separate detached worktree at baseline `46c8eff`; no dependency manifest or lockfile change was applied to `feature/mixer-implementation`.

| Package | Baseline | Isolated candidate |
|---|---:|---:|
| `sqlite3` | 5.1.7 | 6.0.1 |
| `node-gyp` | 8.4.1 | 12.4.0 |
| `tar` | 6.2.1 | 7.5.23 |
| `nodemailer` | 7.0.13 | 10.6.1 |
| `sequelize` | 6.37.8 | 6.37.8 |
| `uuid` | 8.3.2 | 11.1.1, scoped override under Sequelize |

The candidate remained on Node 24.18.0, which meets `sqlite3@6.0.1`'s Node `>=20.17.0` engine requirement. Backend tests passed after each individual SQLite, Nodemailer, and UUID-override change (11/11 each). SQLite authenticate/sync and Nodemailer ESM `createTransport`/`sendMail` stream-transport smoke checks passed. Candidate `npm audit` reported zero advisories. This does not constitute a real SMTP delivery test or full production integration test; the upgrade has not been merged into the current branch.

### Migration 0003 local verification procedure

The current environment has no Docker/Podman, Supabase CLI, `psql`, PostgreSQL server tools, Supabase config, or live database URL. `0003_chat_authorization.test.sql` contains nine pgTAP assertions for authenticated direct-chat creation/reuse, member access, non-member read denial, and unauthorized membership/message inserts. It does not cover storage ownership, read-marker column ownership, or a full anon/grant matrix. **Migration 0003 remains unverified.**

On macOS, use a disposable worktree or copy; do not link it to a production project:

```sh
brew install --cask docker
open -a Docker
# Wait for Docker Desktop to finish starting.
brew install supabase/tap/supabase
supabase --version

# From the repository worktree, create and enter a disposable test worktree:
DB_WORKTREE="$(mktemp -d "$TMPDIR/mixer-db-validation.XXXXXX")"
git worktree add --detach "$DB_WORKTREE" 46c8eff
cd "$DB_WORKTREE"

# Initialize only this test worktree, then run local Supabase:
supabase init
supabase start
supabase status
supabase db reset
supabase test db
supabase stop
```

The repository has already passed the four disposable local pgTAP suites (49 assertions) and local Chat/Storage API integration tests. This procedure documents migration replay and local validation; the remaining step is staging/production inspection. Do not apply migrations to production based on local evidence alone.

### Current branch regression results

- `npm test`: passed (11 backend tests, frontend production build, and frontend lint).
- `cd frontend && npx tsc --noEmit`: passed.
- Root `npm audit`: 0 advisories.
- Backend `npm audit`: 10 findings (1 critical, 5 high, 2 moderate, 2 low); candidate worktree results do not change this branch's audit status.
- No migration was applied, no credential was rotated, no Git history was rewritten, and no dependency changes were applied to this branch.
