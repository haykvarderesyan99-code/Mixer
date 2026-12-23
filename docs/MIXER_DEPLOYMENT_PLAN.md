# Mixer — Deployment Readiness & Prioritized Implementation Plan

> **Implementation follow-up:** `.gitignore` excludes `backend/.env`, which has been removed from the current branch while its local copy is preserved. Historical exposure and credential rotation remain release blockers. Express now has Helmet headers, bounded parsers, bounded image uploads, and TURN/LiveKit credential endpoints with membership and rate-limit checks. It still initializes/syncs legacy SQLite and stores files on local disk; do not deploy it unchanged. Backend auth/provider configuration and deployed RLS remain unverified against live Supabase. Frontend npm audit is clear; backend npm audit retains one high `tar` finding in the SQLite native-build chain.

> **Audit date:** November 12, 2026  
> **Scope:** Repository source, tracked environment-file names (secret values suppressed), frontend build/lint, and backend syntax check. No live Supabase, provider, browser, or cloud deployment test was performed.

## Executive recommendation

Mixer is **not production-deployable as a complete social platform**. The frontend builds, but much of its feed/chat behavior is local demo state; live chat schema/policies are incomplete and unsafe; the frontend environment uses placeholders; and no deployment topology or CI deployment configuration exists.

Keep Supabase as the canonical identity, PostgreSQL, storage, and (where appropriate) realtime system. Do not add a second production database or another general-purpose realtime stack. Keep a backend only for server-side secrets and privileged integrations, with Supabase access-token validation and narrow authorization. Do not deploy the current Express server unchanged: it initializes SQLite, calls `sequelize.sync()`, writes uploads to local disk, and binds to `127.0.0.1`.

**Immediate release blocker:** `backend/.env` was tracked and contains a `JWT_SECRET` key. It has been removed from the current branch; the local file is preserved/ignored, but the earlier commit remains in history. Do not publish or copy its value. Rotate the key and follow the repository's approved secret-remediation/history process before deployment.

**Recommended first code milestone (after secret rotation):** deliver a secure, persistent Supabase 1:1 messaging vertical slice. It is the core differentiator with partial schema/hooks already present, and it forces the authentication, RLS, persistence, realtime, and storage decisions the rest of the app depends on. Keep this milestone limited to DM chats/messages; do not include communities, calls, feed, billing, or broad UI redesign.

## 1. Current deployment topology and blockers

| Layer | Current repository state | Deployment implication |
|---|---|---|
| Frontend | React/Vite SPA, build succeeds; one 827.20 kB JS chunk (247.72 kB gzip). | Can be hosted as static assets behind HTTPS/CDN with SPA fallback, but private/public routes and SEO behavior need correction. |
| Identity/data | Supabase client and migrations exist; checked-in frontend key is a placeholder and no `frontend/.env.local` was found. | No live authentication/database configuration was verified. Provision separate staging and production Supabase projects and supply build/runtime configuration through the host's secret/config store. |
| Express | Legacy SQLite API plus AI proxy; `index.js` imports Sequelize models, syncs SQLite at startup, and listens on loopback. | Not ready for a normal container/managed ingress. Extract or isolate the required BFF capability, bind to the platform port/interface, and remove production dependency on SQLite before hosting it. |
| Realtime | Supabase message Realtime hooks coexist with a legacy Socket.IO implementation. The active persistent chat UI uses direct Supabase message inserts/reads plus a source-wired Realtime subscription. Socket.IO now accepts Supabase access tokens and resolves mapped legacy identities to canonical UUIDs. Live membership and deployed RLS remain unverified. | Select one authoritative message event path before cutover. Do not claim live Realtime delivery or Socket.IO authorization until staging and production evidence exist. |
| Media | Supabase avatar/media buckets exist; legacy Express uploads use local disk with no type/size checks. Current chat/post media stays in browser-local URLs/data. | Use Supabase Storage with object-level authorization; do not rely on ephemeral deployment disks. |
| Database | Supabase migrations `0001`–`0005` exist; local disposable pgTAP evidence is recorded, but deployed migration/policy state remains unknown. Legacy Sequelize models still cover several social features. | Do not dual-write or treat SQLite as a production source. Validate every migration against disposable PostgreSQL before release and inspect the target database before applying. |
| Delivery/operations | No Dockerfile, Compose file, hosting manifest, or CI deployment workflow was found. | Select a hosting provider only after the backend boundary and migration workflow are settled. Add automated checks and staged rollout before production. |

## 2. Route and endpoint inventory

### Frontend routes

`frontend/src/main.tsx` defines:

- `/` — `App`, nested under `Layout`
- `/favorites`, `/bots`, `/academy`, `/profile`, `/settings`, `/about` — nested under the same `Layout`
- `/signup`, `/login` — outside `Layout`
- `*` — not-found page

When Supabase is configured, `Layout` redirects signed-out users from its nested route group to `/login` in a client-side effect. This currently includes `/about` and `/academy`; they are not public routes in that configuration. It is not a server-side authorization boundary or public SEO implementation. When Supabase is unconfigured, the demo workspace is allowed.

There are no routed product areas for communities/channels, tasks/organization, premium/billing, news, phone recovery, or calls. Related content in the dashboard is mock UI rather than a corresponding routed, persisted feature. Chat-style selectors and the dark/light theme are local presentation choices, not a complete preference system.

### Express HTTP routes

`backend/config/routes.js` registers the following routers. Except for the AI router and health/docs/static endpoints, feature routers use legacy authentication that expects a numeric user ID.

| Mount | Endpoints declared in router | Authentication/notes |
|---|---|---|
| `/auth` | `POST /signup`, `POST /signin`, `GET /user` | Signup/signin have an auth rate limit; `GET /user` requires the legacy token. No verify, forgot-password, reset-password, or phone route is registered. |
| `/account` | `PATCH /privacy`, `PATCH /settings/password`, `PATCH /avatar`, `PATCH /bio`, `PATCH /theme`, `DELETE /`, `GET /search/:text`, `GET /:username` | Router-wide legacy authentication; password/delete handlers return explicit 501 responses. Search has no result limit. |
| `/follow` | `GET /requests`, `PATCH /requests/accept/:id`, `PATCH /requests/decline/:id`, `POST /:id` | Router-wide legacy authentication; not wired into the current Supabase-authenticated UI. |
| `/posts` | `POST /`, `POST /:postId/likes`, `GET /:postId/likes`, `GET /:postId`, `DELETE /:postId` | Router-wide legacy authentication; no feed-list endpoint. |
| `/posts/:postId/comments` | `GET /`, `POST /`, `DELETE /:commentId`, `POST /:commentId/reactions`, `GET /:commentId/reactions` | Router-wide legacy authentication; source/docs include unfinished reaction behavior. |
| `/chats` | `GET /`, `POST /dm`, `GET|POST /:chatId/messages`, `POST /:chatId/read`, `DELETE /:chatId/messages/:messageId`, `DELETE /:chatId`, `GET|POST /:chatId/version` | Router-wide legacy authentication; all IDs are from the SQLite/integer system. |
| `/ai` | `POST /generate`, `POST /chat` | Rate-limited but has no authentication middleware. |
| Root | `GET /health`, `/uploads/*`, `/api` Swagger UI | Static local uploads are exposed; health is not proof of database/provider readiness. |

Socket.IO additionally registers call signaling events (`call:join`, `call:leave`, `call:invite`, `call:offer`, `call:answer`, `call:ice-candidate`, `call:hangup`) and DM room/message events. It accepts Supabase access tokens and mapped legacy JWTs. Protected room joins and signaling recheck the Supabase chat membership gateway; the transport test uses a local membership stub, so live Supabase membership and deployed RLS remain UNVERIFIED.

## 3. Environment and provider configuration

Never put secret values in frontend code, documentation, build artifacts, or checked-in examples. `VITE_*` values are public build-time values; only Supabase URL and publishable/anon key belong there, with RLS as the enforcement boundary.

| Variable(s) | Use | Current finding / deployment action |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Frontend Supabase client | Example has placeholder key; no local frontend env file. Configure per environment and verify project-specific RLS before enabling app routes. |
| `VITE_API_URL` | Legacy API/AI/Socket.IO client | Defaults to localhost. Set only if a supported BFF remains; the current backend is not production-ready. |
| `VITE_GIPHY_API_KEY` | GIPHY picker | Example placeholder only. Treat as public client key; configure provider limits and verify GIPHY attribution requirements. |
| `VITE_MIXER_LOGO_URL` | Optional logo image | Optional; example is empty. |
| `PORT`, `CLIENT_ORIGIN`, `NODE_ENV` | Express runtime/listener/CORS | `PORT` and `CLIENT_ORIGIN` appear in the backend example; set production values explicitly. Current listener uses `127.0.0.1`; production CORS includes a localhost allowance. |
| `JWT_SECRET` | Legacy Express JWT | Previously tracked in `backend/.env`; current-branch deletion does not erase history. Rotate and follow the approved history-remediation process. Do not reuse it. Retire this local JWT system once clients are migrated. |
| `DB_NAME` | Legacy SQLite filename | Example/default only. Do not use SQLite as the production canonical data store. |
| `DEEPSEEK_API_KEY` | Backend AI provider | Read server-side only; not documented in checked-in example or tracked environment key list. Add only to a secret store if the AI BFF is retained. Authenticate/authorize and quota the route first. |
| `GMAIL_HOST`, `GMAIL_USER`, `GMAIL_PASS` | Legacy Nodemailer module | Read by source but absent from the checked-in backend example. The current Supabase auth UI does not call an Express recovery route. Prefer Supabase Auth email configuration or document/configure a single tested mail delivery path. |

The source scan found no references to Twilio, Turnstile, LiveKit, Sentry, or VAPID environment variables. These are possible future integrations, not current configured providers.

## 4. Supabase migration and RLS readiness

Current migrations define:

- `0001_foundation.sql`: `profiles`, profile provisioning trigger, profile RLS, and private `avatars` bucket policies.
- `0002_messages_realtime.sql`: `chats`, `chat_members`, `messages`, message indexes, Realtime publication entries, and `media` bucket policies.

There are no Supabase migrations for posts, comments, follows, stories, saved posts, blocks, notifications, groups, communities/channels, academy progress, billing, or phone verification. Treat these features as absent from the canonical database.

Before deploying the chat migration:

1. Migration `0003` replaces direct chat-member insert policy with the narrow `create_direct_chat` RPC and non-recursive membership helper; staged/live grant verification remains required.
2. Migration `0003` constrains read-marker updates and removes authenticated message update/delete grants; staged/live policy verification remains required.
3. Migration `0003` restricts media reads to owner folders; shared chat-member media is not yet implemented.
4. Migration `0002` now guards publication replay and skips baseline policy recreation after `0003`'s helper exists; explicit replay verification remains required.
5. Local pgTAP role tests passed in disposable PostgreSQL/Supabase, but staging and production role/grant tests remain required.
6. Confirm `supabase_realtime` table publication and provider project configuration in staging.

Do not put the Supabase service-role key in the browser. If a privileged server action is necessary, isolate it in the server BFF and limit the operation, authorization, logging, and key scope.

## 5. Prioritized implementation roadmap

### P0 — Secret incident response (before any deployment)

- Rotate/revoke the credential represented by the tracked `backend/.env` key.
- Remove the secret-bearing file from the Git index and follow the approved history cleanup/secret-scanning procedure; do not rewrite shared history without repository-owner approval.
- Verify the replacement exists only in the intended secret store and check the remaining Git diff/history without printing values.

**Exit gate:** credential rotation is confirmed by its owner; no active secret-bearing env file is tracked; repository secret scan has no unresolved live credential.

### P1 — First code milestone: secure persistent 1:1 Supabase messaging

Limit scope to direct chats and text messages:

1. Fix and test membership/message RLS; add a safe direct-chat creation RPC and supporting indexes.
2. Wire `useChats` and `useMessages` into the UI; implement actual insert/read/refresh behavior and remove fabricated replies.
3. Use Supabase Realtime for inserts and chat membership/presence only where needed; remove the legacy Socket.IO DM path from the UI.
4. Implement bounded history pagination with `(created_at, id)` cursor and deterministic ordering.
5. Add authenticated chat media upload only after storage policies enforce access for authorized chat members.

**Acceptance gates:** two authenticated users can create/reuse one DM, send and receive a message after refresh, and paginate older messages without duplicates/skips; a non-member cannot list, join, read, send to, or fetch media for that chat; unauthenticated requests are denied; RLS tests pass on a disposable Supabase project. Verify duplicate delivery handling and cleanup of subscriptions on navigation.

### P2 — Identity, account safety, and profile foundation

- Add a real password recovery/change flow using Supabase Auth; decide email confirmation and session recovery behavior.
- Implement phone verification only after SMS provider, regional availability, consent, abuse controls, and recovery policy are selected.
- Persist profile settings, privacy, blocks, and account deletion through authorized Supabase/RPC flows; remove fake sample phone/details and success-shaped stubs.
- Establish retention/export/delete semantics and audit logs for sensitive account actions.

### P3 — Durable social graph and feed

- Design idempotent migrations/RLS for posts, media, comments, reactions, follows, saved items, and stories with expiry semantics.
- Implement bounded feed queries, transactional write rules, and frontend loading/error/empty states.
- Ensure user privacy/block settings are enforced in data policies and every feed/search path, not only in UI state.

### P4 — Communities, groups, channels, and permissions

- Define community ownership, membership, invitations, moderation roles, private/public visibility, channel types, and permission inheritance before schema work.
- Add RLS/RPC tests for join/invite/kick/ban/moderation boundaries.
- Implement group chat using the chosen Supabase message model; do not emulate a community as a fake contact.

### P5 — AI, notifications, discovery, and provider hardening

- Authenticate the AI gateway with Supabase JWT verification; enforce role/mode allowlists, prompt/body limits, timeouts, per-user quotas, and safe upstream error reporting.
- Avoid sending hidden/private data to AI providers without explicit user consent and retention rules.
- Add durable notification storage and event authorization before browser/push delivery.
- Build search/discovery with privacy-aware database filtering and query bounds.
- Validate GIPHY client-key restrictions, rating, link/attribution requirements, and GIF persistence before launch.

### P6 — Calls and rich media

- First make 1:1 audio/video signaling authorized and reliable with measured network tests and a TURN path.
- For group calls, select a managed SFU (for example, LiveKit) only when product needs and operating costs are approved. Do not extend an unvalidated mesh.
- Add recording/media formats and upload limits based on supported browsers and storage costs; verify iOS Safari separately.

### P7 — Academy, personal organization, premium, and worldwide discovery

- Track tutorial/course progress; add tasks/organization only after the data model and privacy rules are designed.
- Introduce subscriptions, entitlements, premium AI models, and payment webhooks only with billing/legal requirements, idempotency, and entitlement tests.
- Treat news/worldwide discovery as a separate sourced-content and moderation problem, not an unreviewed external feed.

### Cross-cutting launch requirements

- **Security:** secret scanning, dependency checks, secure headers, production CORS, authentication and authorization tests, rate/abuse limits, upload validation, backup/restore and deletion drills.
- **Quality:** build/typecheck/lint, unit/integration/RLS tests, accessible keyboard/screen-reader checks, and supported-device testing.
- **Performance:** split heavy routes/GIPHY/call bundles; measure LCP/INP/CLS on representative mobile networks; set budgets from measured baseline.
- **SEO:** decide which pages are public, avoid redirecting them behind auth, and provide crawlable metadata/rendering for those public pages.
- **Operations/cost:** staging and production isolation, migration automation, health/readiness endpoints, error monitoring, log redaction, usage limits, storage retention, and spend alerts.

## 6. Deployment sequence (after readiness gates)

1. **Staging first:** provision a separate Supabase project, apply migrations via the chosen versioned migration workflow, run RLS/storage tests, and configure only required provider secrets.
2. **Frontend:** deploy static build to HTTPS/CDN with SPA fallback and exact `VITE_*` build variables. Keep secret values out of the frontend build.
3. **Backend, if retained:** isolate the AI/BFF from legacy Sequelize initialization; use platform `PORT`, bind to `0.0.0.0`, verify Supabase JWTs, configure exact CORS origins, and expose readiness that checks required dependencies. Do not ship local SQLite or local uploads as production persistence.
4. **Canary/release:** enable the first data-backed feature for test users, observe auth/RLS failures, delivery latency, provider usage, and storage costs; expand only after acceptance criteria pass.
5. **Rollback:** preserve backwards-compatible migrations where practical, disable feature flags before schema rollback, and document database backup/restore recovery. Never use destructive sync options.

### Audit evidence links

- [MIXER_GAP_AUDIT.md](./MIXER_GAP_AUDIT.md)
- [MIXER_FEATURE_MATRIX.md](./MIXER_FEATURE_MATRIX.md)
- [MIXER_API_KEYS.md](./MIXER_API_KEYS.md)
- [MIXER_SECURITY_CHECKLIST.md](./MIXER_SECURITY_CHECKLIST.md)
- [MIXER_PERFORMANCE_PLAN.md](./MIXER_PERFORMANCE_PLAN.md)
