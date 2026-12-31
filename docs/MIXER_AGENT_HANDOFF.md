# Mixer Agent Handoff (shared source of truth)

**Repo:** `/Users/amalya/Mixer` · **Branch:** `feature/mixer-integration-audit` · **HEAD:** `7108c85`
**Last updated:** 2026-12-24 (Phase 3C messaging hardening + AI Lab integration, independent continuation).

## How to resume
1. Read `docs/AI_TASKBOARD.md`, `docs/MIXER_MASTER_IMPLEMENTATION_REPORT.md`, `docs/MIXER_FEATURE_COMPLETION_MATRIX.md`, this file, and `docs/MIXER_PHASE_3B_CHECKPOINT.md`.
2. Run `git status --short --branch` and `git log -1 --oneline`; do NOT reset/clean/restore.
3. Run `cd backend && MIXER_SOCKET_TRANSPORT_TEST=1 npm test` to confirm baseline (last: 75/75 pass, exit 0).
4. Read-only DB check: `sqlite3 "file:backend/data/database.sqlite?mode=ro"` aggregate counts only. Last: 11 users, 11 unmapped, integrity ok.

## Ownership model
- **Cline** — primary implementation (this working tree). Pause Cline writes before any independent Copilot review.
- **GitHub Copilot** — independent reviewer only; must not edit the same tree concurrently.
- No concurrent writers on the shared tree; isolated worktrees/branches otherwise.

## Current state snapshot
- Phase 3A (privacy route, persistent posts/comments API, feed, frontend `PersistentFeed`) — implemented and locally tested.
- Phase 3B feed privacy semantics — **resolved**: approved follow authorizes private-account feed visibility; pending/removed do not; missing users fail closed; lookup failure returns 503. Tests: `backend/test/feedPrivacy.test.js` (3 HTTP tests, pass).
- Social graph (unfollow, followers/following, status) — implemented + tested (`test/socialGraph.test.js`).
- Feed index migration (additive, idempotent) — implemented + tested on isolated DB; NOT applied to production DB.
- Known defect: `backend/index.js` retains legacy `JWT_SECRET` startup block + manual legacy `io.use` branch duplicating `createSocketAuthMiddleware`; startup without `JWT_SECRET` fails in non-production. Needs failing regression test + owner-approved fix.
- Implemented-but-not-standalone-tested: follow request accept/decline, post likes, comment delete ownership.

## Preservation rules (absolute)
Never: `git reset --hard`, `git clean`, discard/overwrite uncommitted work, delete backups, delete/reset the 11 legacy users, run destructive production SQL/migrations, expose secrets, bypass auth/RLS, commit/push/deploy without authorization, replace real integrations with mocks.

## Latest session (2026-12-24, Phase 3C messaging hardening + AI Lab integration)
- Supabase chat authorization now validates the direct-participant pair and a membership row, and checks the mutual block table via the UUID↔legacy mapping. The same gateway is used by Socket.IO and call-token authorization.
- `PersistentChatWorkspace` resets stale typing/presence/read state on conversation switch, refreshes persisted history on socket delivery, persists `last_read_at`, exposes retry actions, and starts authenticated calls through the existing `CallPanel`/TURN/LiveKit-token path.
- `useMessages` adds independent pagination loading state, duplicate-send guard, UPDATE/reconnect reconciliation, and message retry; no duplicate messaging transport was introduced.
- AI Lab (`frontend/pages/bots.tsx`) now mounts the authenticated `AIAssistantPanel`; AI panel adds saved-conversation loading and delete controls against the existing `/ai/conversations` API.
- Verification: backend default suite **110 passed, 0 failed, 2 skipped**; opt-in transport suite **112 passed, 0 failed, 0 skipped**; frontend typecheck, lint, and production build exit 0. Live Supabase, live AI provider, LiveKit/TURN media, and deployed RLS remain UNVERIFIED/blocked by missing authorized credentials.

## Previous session (2026-12-21, Phase 4 persistent notifications)
- New notification backend (model/service/controller/router/migration), routes under `/notifications`; events from like/comment/follow; `notifications.test.js`.
- Frontend `PersistentNotifications.tsx` + `api.ts` helpers; demo notification panel replaced in `App.tsx`.
- Backend **90 pass** (`MIXER_SOCKET_TRANSPORT_TEST=1 npm test`, exit 0); lint/build pass.
- Copilot review: NOT PERFORMED.

## Previous session (2026-12-21, Phase 3 AI + realtime UI)
- Centralized AI providers (`src/ai/providers.js`): DeepSeek, Anthropic, OpenAI, Groq, Gemini; context budgeting (Groq TPM/context fix), Anthropic+OpenAI formats, normalized errors, fallback, `/ai/models`. `aiProviders.test.js` 7 pass.
- AI workspace UI rewritten (model selector, modes, stop/regenerate/copy/retry, honest availability).
- Chat UI wired to typing/presence/read receipts via extended `useSocket`.
- **No provider API keys in local env** → live AI requests BLOCKED (documented, not faked).
- Backend **89 pass** (`MIXER_SOCKET_TRANSPORT_TEST=1 npm test`, exit 0); tsc/lint/build pass.
- Copilot review: NOT PERFORMED.

## Previous session (2026-12-21, Phase 3B saved posts + blocking + realtime)
- Saved posts backend+frontend (SavedPost model, migration, routes, `favorites.tsx`).
- Blocking backend+frontend (Block model, `/blocks` router, enforced in follow/profile/feed/saved), `settings.tsx` real blocked list.
- Socket.IO `dm:typing`, `dm:read`, `presence:subscribe`/`presence:update` (membership-authorized, server-derived identity).
- Backend **82 pass** (`MIXER_SOCKET_TRANSPORT_TEST=1 npm test`, exit 0); lint/build pass.
- Reconstructed truncated untracked `AccountLinkPanel.tsx` head.
- Copilot review: NOT PERFORMED this session.

## Previous session (2026-12-20, cont. 2)
- P0 done: `backend/index.js` legacy `JWT_SECRET` block + dead manual socket branch removed; now `io.use(createSocketAuthMiddleware())`. Regression test `backend/test/startupWithoutLegacySecret.test.js`.
- P1 done: frontend likes integrated (`api.ts`, `PersistentFeed.tsx`) — count, liked state, toggle with pending guard + error, server-synced.
- Baseline now **79 backend tests pass** (`MIXER_SOCKET_TRANSPORT_TEST=1 npm test`, exit 0).
- Copilot review: NOT performed this session.

## Exact next task
Write HTTP regression tests for `PATCH /follow/requests/accept/:id` and `/decline/:id` (ownership + private-profile effect), and private-profile profile-route response-body cases (anonymous/non-follower/unapproved/approved/owner/lookup-failure 503); then likes persistence + comment delete ownership tests and frontend wiring. Copilot review: not performed this session.
