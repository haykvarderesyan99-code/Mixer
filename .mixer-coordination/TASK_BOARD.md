# Mixer Task Board

> Status values: NOT STARTED / IN PROGRESS / IMPLEMENTED / TESTED AND PASSING /
> PARTIALLY IMPLEMENTED / BLOCKED / DEFERRED. Owner: K = Kilo, G = CodeGPT (backend), C = Cline (frontend).
> Every task needs: scope, acceptance criteria, test requirements.

## In progress / assigned now

| ID | Task | Owner | Priority | Status | Scope & acceptance criteria | Test requirements |
|----|------|-------|----------|--------|----------------------------|-------------------|
| K-1 | Account deletion: genuine DB-backed verification, authorization, safe deletion semantics | K | P0 | TESTED AND PASSING | Fixed `deleteUserAccount` chat-cleanup order bug (destroy user before cleanup so both-deleted 1:1 chats are removed). Soft-delete + cascade follows. Owner-only deletion, 401 unauth, 404 missing. | `backend/test/accountDeletion.integration.test.js` — 4/4 PASS on isolated SQLite |
| K-2 | Academy/learning: distinguish real features from placeholder content; make at least one lesson flow persistent | K | P2 | TESTED AND PASSING | Backend: LessonProgress model, service, controller, router, provider, migration. Frontend: academy.tsx uses real progress from `/academy/progress` API, TutorialCard accepts id/onComplete/completed. TutorialCard updated with id prop. App.tsx updated with ids. | Backend: `test/academy.integration.test.js` 1/1 PASS. Frontend: tsc/lint/build all exit 0 |
| K-3 | Deployment readiness: Dockerfile, CI gates, prod config review (no credentials exposed) | K | P2 | PARTIALLY IMPLEMENTED | Dockerfile, Dockerfile.frontend, docker-compose.yml, .dockerignore created; CI already runs backend tests + frontend typecheck/lint/build; Docker daemon not available locally so `docker build` unverified | CI workflow review; secret scan; `docker build` when daemon available |
| K-10 | Media upload backend endpoint: POST /media/upload with validation | K | P2 | TESTED AND PASSING | media.service.js, media.controller.js, media.router.js, media.provider.js created; mounted at /media/upload in routes.js; 10MB limit, MIME validation, file-type verification | `test/mediaService.unit.test.js` — 6/6 PASS; startup test passes (only EPERM environmental) |
| K-11 | Follow requests: accept/decline end-to-end (backend validator defect + frontend UI) | K | P1 | TESTED AND PASSING | Fixed `accept-request.validator.js` / `decline-request.validator.js` mutating rows before the controller re-checked them (accept always 400, decline always 404). Added `FollowRequestsPanel` wired into `/notifications`, `getFollowRequests` / `acceptFollowRequest` / `declineFollowRequest` API, and a real validator+controller chain test. Also wired account-deletion cascade in `account.controller.deleteAccount`. | `backend/test/followRequestChain.test.js` PASS; `accountDeletion.integration.test.js` PASS; backend suite 261 tests / 259 pass / 0 fail / 2 skipped; frontend tsc/lint/build exit 0. Browser journey NOT TESTED (needs two accounts). |
| K-4 | Frontend verification: tsc, lint, build after staged changes | K | P0 | TESTED AND PASSING | `tsc --noEmit`, `eslint`, `vite build` all exit 0 | tsc/lint/build exit 0 |
| G-1 | Persistent social: posts, feed, follows, comments, blocking, saved posts (real SQLite persistence) | G | P1 | IMPLEMENTED IN STAGED MAIN TREE | Post/controller/service/model already in staged main tree (~197 files): findPosts/countPosts/findPostsByAuthors with excludeAuthorIds blocking, canViewerAccessPost, getFeed with scope=following, savePost/unsavePost/getSavedPosts with access control, post validation, notification on like. CodeGPT: verify staged version is complete, focus on G-2/G-3/G-4 instead of re-implementing G-1. | Integration tests on isolated SQLite (bypass network if needed) |
| G-2 | Notifications: event generation, persistence, unread count, mark read, dedupe | G | P1 | NOT STARTED | NotificationService already exists; wire controllers/routes; ensure actor-scoped reads, no self-notify, dedupe | Unit + HTTP integration tests on isolated SQLite |
| G-3 | AI: provider routing, error handling, fallback, conversation persistence | G | P2 | IN PROGRESS | AI service verified (multi-provider, fallback, error normalization). Adding AIConversation/AIMessage models + service + controller + router + provider + registration. | Service unit tests with mock fetch; integration test on isolated SQLite |
| G-4 | Privacy & blocking enforcement across profiles/feeds/messaging | G | P1 | NOT STARTED | Confirm `isBlockedEitherWay` used in feed/profile/message paths; private-account DM gating | Negative/positive authorization tests |
| C-1 | Messaging + realtime: DM persistence, typing, read receipts, presence, reconnect | C | P1 | NOT STARTED | Wire Socket.IO handlers to Supabase/chat gateway; persistent message storage; ordering + dedupe; reconnect handling | Socket tests blocked by sandbox; use isolated SQLite unit tests where possible |
| C-2 | Media + storage: secure uploads, MIME/size validation, access control, retention | C | P2 | NOT STARTED | Multer upload with signature check, 10MB limit, private storage path, authorization on download | Upload validation tests; access-control tests |
| C-3 | Calls: WebRTC interface, TURN/LiveKit token issuance, authorization, lifecycle | C | P2 | PARTIALLY IMPLEMENTED | CallPanel has full WebRTC + Socket.IO signaling. Kilo added `/calls/turn` TURN credential integration (replaces hardcoded STUN). `/calls/turn` and `/calls/livekit-token` REST endpoints exist in calls.router.js with membership authorization. | Calls router unit tests (partially present); Socket tests blocked by sandbox EPERM |

## Backlog (not started)

| ID | Task | Owner | Priority | Status | Notes |
|----|------|-------|----------|--------|-------|
| G-5 | Multi-provider AI registry: streaming, quotas, cost accounting | G | P2 | PARTIALLY IMPLEMENTED | Hyperversa (2026-12-25): provider capability metadata (getProviderCapabilities/getModelCapabilities), streaming fallback (bounded, before any chunk, retryable only), usage metadata in streaming, partial persistence on abort, tighter model-check rate limiter (5/min), controller unit test. Live keys BLOCKED (B2); mock-fetch tests only. 33/33 AI unit tests pass. | Live provider smoke tests when keys available; HTTP AI tests need non-EPERM env (B1).
| F-1 | Authenticated frontend completion: layout, nav, messaging, media, settings | F | P1 | COMPLETED | Two-column authenticated layout (feed | chat+notifications), mobile Feed/Messages/Activity tab nav, notifications visible when authed, merge typing/presence/read state (spread), names instead of UUIDs, partner online/offline indicator, resolveMediaUrl for backend-relative media + restricted accept list, truthful password change via supabase.auth.updateUser. tsc/lint/build exit 0, lint 0 warnings. | None new; B1-B4 environmental remain.
| C-4 | Search: permission-aware user/content search | C | P3 | NOT STARTED | Build on persistent social data |
| K-5 | PWA manifest + service worker | K | P3 | NOT STARTED | |
| K-6 | Code splitting / lazy loading | K | P3 | NOT STARTED | 827kB single chunk currently |

## Review & integration (Kilo owns)

| ID | Task | Owner | Priority | Status | Notes |
|----|------|-------|----------|--------|-------|
| K-7 | CodeGPT/Cline peer review of each other's diffs | K | P1 | NOT STARTED | Agents review; Kilo integrates verified changes |
| K-8 | Integrate verified work into `integration/mixer-completion` | K | P1 | NOT STARTED | Resolve conflicts carefully; never discard work |
| K-9 | Final test sweep: backend + frontend + security checks | K | P0 | COMPLETED | Sweep (2026-12-25): 128 backend tests (105 pass, 22 fail all EPERM environmental, 1 cancelled), 33/33 AI unit tests pass, frontend tsc/lint/build exit 0, git diff --check clean. Block-enforcement ported to chat.service.js. See AGENT_LOG. | B1-B4 environmental remain.

## Blockers (see BLOCKERS.md)

- B1: Sandbox network restriction (`connect EPERM` on localhost) prevents HTTP/socket integration tests from running.
- B2: No live AI provider keys — AI tested with mock fetch only.
- B3: No remote Supabase credentials — RLS/deployed policy state unverified.
- B4: Backend `tar` dependency advisory (high) remains unresolved.
