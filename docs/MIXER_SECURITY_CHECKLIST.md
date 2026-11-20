# Mixer — Database & Security Audit Checklist

> **Implementation follow-up:** P0 source hardening is in progress. `backend/.env` is staged for removal from the index and ignored locally; rotate its JWT credential and follow the approved history-cleanup process before deployment. AI routes now require Supabase JWT verification, validate bounded requests, and have a per-user rate limit. Legacy Socket.IO room joins and relays check SQLite membership. Express request bodies and uploads are bounded; uploaded images are checked by file signature and served with a sandbox CSP. Migration `0003_chat_authorization.sql` and pgTAP negative cases are written but **not run** because this workspace has no Supabase CLI, `psql`, or `supabase/config.toml`. No live Supabase/JWKS integration was tested.
>
> The existing finding table records the source state before this follow-up. For current status, use this note and [IMPLEMENTATION_ROADMAP.md](./IMPLEMENTATION_ROADMAP.md). After non-breaking dependency fixes, root `npm audit` reports 0 vulnerabilities; backend `npm audit` reports 10 remaining (1 critical, 5 high, 2 moderate, 2 low), requiring review of major legacy dependency upgrades.

> **Assessment Level:** Critical Infrastructure & Application Security  
> **Date:** November 12, 2026 (source re-validation)  
> **Auditors:** Senior Software Architect & Security Engineer  

---

## 1. Vulnerability & Security Findings Summary

| ID | Category | Severity | Title & Description | Mitigation / Remediation |
|---|---|---|---|---|
| **SEC-01** | **Constrained Image Upload / Local Storage** | **MEDIUM** | Source now limits uploads to JPEG/PNG/WebP/GIF, checks file signatures, caps files at 10 MB, and assigns generated names. Files still use local disk and public `/uploads` URLs. | Move durable media to Supabase Storage with ownership/chat authorization and test rejected/mismatched file content. |
| **SEC-02** | **Authentication Disconnect** | **HIGH** | Socket.IO verifies only the legacy local JWT and numeric `id`; the frontend sends Supabase access tokens, so its signaling connection is rejected. This is broken for current Supabase users, not anonymous access. | Prefer Supabase Realtime/LiveKit consistent with the chosen architecture. If legacy Socket.IO remains, validate Supabase tokens and authorize every room operation against chat membership. |
| **SEC-03** | **Sensitive Endpoint Mocking** | **MEDIUM** | `AccountController.changeUserPassword` and `deleteAccount` return static `200 OK` messages without executing database operations. | Implement real password hashing (`bcrypt` or Supabase `updateUser`) and proper soft/hard deletion with cascading constraints. |
| **SEC-04** | **Unbounded Authenticated Search** | **LOW** | `/account/search/:text` is behind router-wide `isAuthenticated` (the earlier “unauthenticated” title was incorrect), but `findAllUsers()` has no result limit. | Add a bounded result limit and query-length validation if retaining this legacy route. |
| **SEC-05** | **Lack of CSRF Protection on Cookie Fallbacks** | **LOW** | While API predominantly uses Bearer headers, any future cookie-based auth requires explicit CSRF tokens or `SameSite: Strict`. | Ensure auth tokens remain strictly in HTTP authorization headers or secure `SameSite=Lax/Strict` cookies. |
| **SEC-06** | **Static Upload Directory Serving** | **MEDIUM** | `/uploads` remains public local static storage, but the route now sets a sandbox CSP and new uploads are restricted to signature-checked images. Existing files were not revalidated. | Move user media to authorization-controlled Supabase Storage and inspect/remove any unsafe legacy uploads before exposure. |
| **SEC-07** | **Rate Limit Scope** | **MEDIUM** | Global HTTP limit remains 120 requests/minute per IP. AI now requires Supabase auth and has a 20/minute per-user in-process limit; it is not distributed and does not account for tokens/cost. | Add shared/distributed limits and per-plan token/cost quotas before horizontal production scaling. |
| **SEC-08** | **Socket.IO Room Authorization** | **HIGH** | `dm:join`, call joins, and call relays now check membership in the legacy SQLite chat model; payload size and message rate are bounded. This transport still expects numeric legacy JWT identities and is not compatible with active Supabase UUID sessions. | Keep it transitional only; test negative event access, then replace it with the canonical Supabase Realtime messaging path. |
| **SEC-09** | **Historical Secret-Bearing Environment File** | **CRITICAL** | `backend/.env` was tracked and contains a `JWT_SECRET` key. Its deletion is staged and the local file is preserved/ignored; the earlier commit remains in history. The value is intentionally omitted. | Rotate/revoke the credential in every environment where it may be used. Obtain owner approval for history cleanup; do not copy the value into logs or documentation. |
| **SEC-10** | **Supabase Chat Membership RLS** | **HIGH** | Migration `0002` contains unsafe self-membership/select policies. New migration `0003_chat_authorization.sql` replaces them with non-recursive membership checks, a restricted direct-chat RPC, and column-limited read-marker updates. The corrective migration and pgTAP tests are not yet applied/run. | Apply only in a disposable Supabase environment first, pass the member/non-member tests, then review and schedule deployment. |
| **SEC-11** | **Private Media Read Scope** | **MEDIUM** | Migration `0002` permits broad authenticated reads. New migration `0003_chat_authorization.sql` narrows reads to the uploader's folder and sets bucket MIME/size limits; this is pending application and is owner-only rather than chat-member sharing. | Verify policies in PostgreSQL, then implement chat-member sharing with signed URLs when the media flow is designed. |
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

### 2.2 Table: `public.chats`
- **Schema:**
  - `id uuid primary key default gen_random_uuid()`
  - `created_by uuid references public.profiles(id) on delete set null`
  - `created_at timestamptz not null default now()`
- **RLS Status:** **ENABLED**
- **Policies:**
  - `select`: Checks membership through `chat_members`; its effective behavior depends on the membership policies, which are currently flawed and may recurse.
  - `insert`: `with check (created_by = auth.uid())` — **SECURE**.

### 2.3 Table: `public.chat_members`
- **Schema:**
  - `chat_id uuid references public.chats(id) on delete cascade`
  - `user_id uuid references public.profiles(id) on delete cascade`
  - `joined_at timestamptz not null default now()`
  - `last_read_at timestamptz`
  - `primary key (chat_id, user_id)`
- **RLS Status:** **ENABLED**
- **Policies:**
  - `select`: The policy checks the same table in a subquery, risking PostgreSQL RLS recursion rather than reliably listing members.
  - `insert`: `with check (user_id = auth.uid())` permits a user to add themselves to any known chat; no invitation or creator authorization exists. It correctly prevents inserting another user's membership.
  - `update`: `using (user_id = auth.uid())` without a corresponding explicit `WITH CHECK`; restrict updates to an allowed `last_read_at` field or provide an explicit row check.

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
- **Policies:**
  - `select`: Tests for membership, but this depends on the flawed/self-recursive `chat_members` policy and is not sufficient to call secure.
  - `insert`: Sender must be `auth.uid()` and an active chat member — **SECURE**.
  - `update`: `USING (sender_id = auth.uid())`; it does not also require membership in the destination chat. Add an explicit `WITH CHECK` and immutable sender/chat ownership rules.
  - `delete`: Restricted to `sender_id = auth.uid()`; live authorization behavior was not database-tested.

### 2.5 Storage Buckets: `avatars` and `media`
- **RLS Status:** **ENABLED**
- **Policies:**
  - `avatars`: Select, insert, update, delete enforced per-user folder layout `(storage.foldername(name))[1] = auth.uid()::text` — **SECURE**.
  - `media`: Select is open to all authenticated users; this does not enforce private-chat membership. Insert/delete are limited to the caller's folder.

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
  - `backend/.env` is tracked despite ignore rules and contains a `JWT_SECRET` key. Its value is not reproduced.
  - No `frontend/.env.local` was found in the workspace; the checked-in Supabase publishable key is a placeholder.
  - Rotate the tracked credential and remove the file/history through the approved remediation process before deployment.
- **Client Origin Enforcement:**
  - `backend/index.js` checks configured origins, but when `CLIENT_ORIGIN` is absent it defaults to development hosts and accepts any `localhost`/`127.0.0.1` origin. Set an explicit production allowlist and do not treat the current local default as a production policy.
- **Payload Limits:**
  - `express.json({ limit: "10mb" })` and `express.urlencoded({ limit: "10mb" })` are active in `backend/index.js`.

## 5. Audit Limits

This is a static source/migration review, not a penetration test or a live PostgreSQL/RLS test. The frontend build, lint, and backend syntax check pass, but no authenticated Supabase session, storage policy, Socket.IO session, upload, or provider integration was exercised. Validate the RLS findings with a disposable Supabase project and role-specific tests before release.
