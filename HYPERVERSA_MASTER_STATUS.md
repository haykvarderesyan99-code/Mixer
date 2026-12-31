# Hyperversa — Master Status

**Updated:** 2026-12-29
**Branch:** `integration/mixer-completion` (uncommitted worktree preserved; no commit/push/deploy performed)

## Milestone: Discovery Engine — privacy-aware search + Explore wiring

### What already works (verified this session)
- Backend test suite: **PASS** — 211 tests, 209 passed, 0 failed, 2 optional transport tests skipped.
- Frontend TypeScript check (`npx tsc --noEmit`): **PASS**.
- Frontend ESLint (`npm run lint`): **PASS**.
- Frontend production build (`npm run build`): **PASS**.
- Backend smoke: `GET /health` → 200; unauthenticated `GET /posts/search/hello` and `GET /account/search/hello` → 401 (auth enforced).

### Implemented in this milestone
1. **Post search (`backend/src/post/post.service.js`)**
   - Privacy filtering now runs **before** pagination, so inaccessible posts cannot consume a page and `total` is exact.
   - Matches title, description, and hashtags (`tags` JSON column).
   - Strips `%`/`_` wildcards from user input; empty query returns no rows.
2. **User search (`backend/src/account/account.service.js`, `account.controller.js`)**
   - Matches username, first name, and last name (previously first name prefix only).
   - Excludes the viewer's own account and any account blocked in either direction.
   - Paginated (`limit`/`offset`, capped at 50) with exact `total`; returns 503 on failure.
   - Fixed pre-existing bug: `AccountService` constructor accepted `blockModel` but never assigned it, so `isBlockedEitherWay` always returned false.
3. **Frontend API (`frontend/src/api.ts`)**
   - Added `searchUsers()` (paginated) and `searchPosts()`; kept `getUserSearch()` as a compatibility wrapper.
4. **Explore page (`frontend/pages/explore.tsx`)**
   - Real Follow/Unfollow via `FollowButton` (was a dead button).
   - People results show display name + username, no longer link every user to the viewer's own `/profile`.
   - Added post search results section with loading/empty/error states.
   - Deduplicates paginated feed results.
5. **Header search (`frontend/src/layout.tsx`)**
   - Functional search form in the header navigating to `/explore?q=...`; syncs with the Explore query string.
6. **Regression tests (`backend/test/discoverySearch.test.js`)**
   - 5 tests: privacy-before-pagination, approved-follower/blocked-author visibility, hashtag + wildcard handling, user search self/block exclusion, user search pagination.

### Files changed
- `backend/src/post/post.service.js`
- `backend/src/account/account.service.js`
- `backend/src/account/account.controller.js`
- `frontend/src/api.ts`
- `frontend/pages/explore.tsx`
- `frontend/src/layout.tsx`
- `backend/test/discoverySearch.test.js` (new)

### Database / API dependencies
- SQLite/Sequelize `User`, `Follow`, `Block`, `Post` models (no schema change).
- `GET /posts/search/:query?limit&offset`
- `GET /account/search/:text?limit&offset`
- `GET /follow/status/:id`, `POST /follow/:id`, `DELETE /follow/:id` (existing).

### Unverified / blockers
- Browser journey for Explore search + follow was **NOT TESTED** (no authenticated Supabase session available in this environment).
- Live Supabase RLS/deployed migration state remains **UNVERIFIED** for every migration.
- No AI provider key configured; AI live calls remain **NOT TESTED**.
- Group chat creation: migrations 0009 and 0010 are **CANDIDATES, not approved**, and they conflict (two idempotency columns, two RPCs, an incomplete revoke). See `HYPERVERSA_MIGRATION_STATUS.md` §3–§4. No group creation is safe to enable until one model is chosen.
- PostgreSQL/pgTAP verification of every Supabase migration test: **BLOCKED** (no local PostgreSQL).

## Milestone: Three-agent verification pass (2026-12-29)

- Frontend `tsc --noEmit`, `npm run lint`, `npm run build`: **PASS** (re-run this session).
- Backend `npm test`: **PASS** — 257 tests, 255 pass, 0 fail, 2 skipped (real Socket.IO transport, opt-in via `MIXER_SOCKET_TRANSPORT_TEST=1`). The group-creation integration suite (`groupCreation.integration.test.js`) passes 19/19 on its own.
- Group UI remains disabled (`GROUP_PENDING`); no frontend caller of any group RPC exists.
- PostgreSQL 17 (PGlite, scratch, no Docker): migration chain and privilege matrix executed. Found 0008 parse defect and confirmed C3 by privilege check.
- New unapplied candidates: `0011_group_chat_client_revoke.sql` (closes C3), `0012_messaging_unread_view.sql` (`chat_unread_counts`, security_invoker). 9/9 engine checks PASS.
- OpenRouter independent review: **BLOCKED** — free endpoints returned HTTP 429 (rate-limited) on two models. No review was performed or claimed.
- Details: `HYPERVERSA_SQL_FUNCTION_INVENTORY.md`.

### Next concrete implementation task
- Database decision, not code: choose the group-creation model (recommended Model A, trusted backend only), then reconcile 0009/0010 into one consistent candidate. Awaiting owner review before any migration is applied.

## Milestone: Profile truthfulness + `scope=mine` feed (2026-12-30)

### Implemented
1. **`GET /posts?scope=mine`** (`backend/src/post/post.controller.js`)
   - New feed scope returning only the authenticated viewer's own posts with an exact `total` (used for the profile post count). No privacy weakening: the viewer always sees their own posts.
2. **Profile page fake-data removal** (`frontend/pages/profile.tsx`)
   - Replaced hardcoded `posts="128"` with the real count from `scope=mine` (`—` while loading, "Could not load" on failure).
   - Removed fake contact links (`wa.me/1234567890`, `t.me/mixerapp`, `instagram.com/mixerapp`, `discord.com/invite/mixerapp`) — these were dead/fake buttons violating the no-fake-data product rule.
   - Removed fake achievement badges (`AI Creator`, `Community Host`, `Premium Member`); the achievements row renders empty until a real achievement source exists.
   - Replaced the fake "Contact" panel with a real "Your details" panel (email + real post count).
3. **Settings loading state** (`frontend/pages/settings.tsx`)
   - `settingsLoading` was assigned but never read (pre-existing lint/tsc failure in the uncommitted tree). Now renders a real loading notice while server settings load.
4. **Regression test** (`backend/test/feed.test.js`)
   - New test: `scope=mine` returns only the viewer's posts, excludes other users' posts, exact total, pagination within scope.

### Verification (all executed this session)
- `node --test backend/test/feed.test.js` — **PASS** 4/4.
- `npm --prefix backend test` — **PASS** 260 tests, 258 pass, 0 fail, 2 skipped (opt-in transport).
- `cd frontend && npx tsc --noEmit` — **PASS**.
- `cd frontend && npm run lint` — **PASS**.
- `cd frontend && npm run build` — **PASS**.
- Backend smoke: `/health` 200; unauthenticated `GET /posts?scope=mine` → 401 (auth enforced); startup migrations applied.
- `git diff --check` — **PASS**.
- Browser journey — **NOT TESTED** (no authenticated Supabase session in this environment).

### Files changed
- `backend/src/post/post.controller.js`
- `backend/test/feed.test.js`
- `frontend/src/api.ts` (`FeedScope` now includes `"mine"`)
- `frontend/pages/profile.tsx`
- `frontend/pages/settings.tsx`

### Group-creation checkpoint (unchanged)
- `POST /groups` backend endpoint: 20/20 integration tests **PASS** (re-verified this session).
- Frontend group creation remains **DISABLED** (`GROUP_PENDING`); no frontend caller of any group RPC.
- Migrations 0010/0011 remain candidates, not applied; 0008/0009/0012/0004/0007 untouched.

## Milestone: Follow-request accept/decline + search pagination + delete-confirm fix (2026-12-30)

### Defect found and fixed (backend)
- `PATCH /follow/requests/accept/:id` always returned **400** and `PATCH /follow/requests/decline/:id` always returned **404** on the real router. `accept-request.validator.js` / `decline-request.validator.js` mutated the row (`approved = true` / `destroy()`) and then the controller re-checked `request.approved` / re-fetched the row. The existing controller test bypassed the validators, so the defect was hidden.
- Validators are now pure (existence + ownership only); the controller performs the state change.

### Implemented (frontend + wiring)
1. **Follow requests UI** — `frontend/src/components/FollowRequestsPanel.tsx` (new) loads `GET /follow/requests`, accepts via `PATCH /follow/requests/accept/:id`, declines via `PATCH /follow/requests/decline/:id`, with loading/empty/error/retry states. Wired into `frontend/pages/notifications.tsx` above the activity feed.
2. **Follow request API** — `frontend/src/api.ts`: `getFollowRequests`, `acceptFollowRequest`, `declineFollowRequest`, `FollowRequestItem` type.
3. **Explore search pagination** — `frontend/pages/explore.tsx`: "Load more people" / "Load more posts" using the existing `limit`/`offset` API, deduplicating by id.
4. **Saved page dead buttons** — `frontend/pages/favorites.tsx`: like button now calls `togglePostLike` and updates the real count; removed the no-op `onShare` (`frontend/src/components/PostCard.tsx` now renders Share only when a handler exists).
5. **Delete-account confirmation unreachable** — `frontend/pages/settings.tsx`: "Delete account" set `deleteConfirmation` to `""`, so the confirm block (`deleteConfirmation !== ""`) never rendered. Added `showDeleteConfirm` state plus a Cancel button.
6. **Account deletion cascade wired** — `backend/src/account/account.controller.js`: `deleteAccount` now calls `service.deleteUserAccount(userId)` (transactional soft-delete + follow removal + chat cleanup) when available, with the previous soft-delete fallback retained.

### Regression tests
- `backend/test/followRequestChain.test.js` (new): mounts the real validator + controller chain over HTTP; verifies ownership 403s, accept 200 + `approved=true`, re-accept 400, decline 200 + row removed, missing 404. It failed before the validator fix.
- `backend/test/accountDeletion.integration.test.js`: added a controller test that `deleteUserAccount` is preferred and a missing user maps to 404.

### Verification (executed this session)
- `node --test test/followRequestChain.test.js` — **PASS** (failed before the fix: accept returned 400).
- `npm --prefix backend test` — **PASS**: 261 tests, 259 pass, 0 fail, 2 skipped (opt-in Socket.IO transport).
- `cd frontend && npx tsc --noEmit` — **PASS**.
- `cd frontend && npm run lint` — **PASS**.
- `cd frontend && npm run build` — **PASS**.

### Not verified / blockers
- Browser journey for follow requests (needs two authenticated Supabase accounts, one private) — **NOT TESTED**.
- Live Supabase / deployed RLS / migrations remain **UNVERIFIED**; group creation remains **DISABLED** and 0010/0011 remain candidates.

## Milestone: Messaging unread state + conversation activity ordering (2026-12-31)

### Implemented
1. **Pure chat-activity module** (`frontend/src/lib/chatActivity.ts`)
   - `countUnreadForMember`, `latestMessageOf`, `applyIncomingMessage` (de-dupes redelivered rows, own messages never unread), `markActivityRead` (never moves the marker backwards), `sortChatsByActivity`, `totalUnreadOf`, `chatPreview`, `chatTimestamp`.
   - Unread is derived from RLS-protected rows (`chat_members.last_read_at` + `messages`) because candidate migration `0012_messaging_unread_view.sql` is **not approved** and was not relied on.
2. **`useChats` hook** (`frontend/src/hooks/useChats.ts`)
   - Loads per-conversation latest message and exact unread count; conversations now sort by latest activity (fallback: chat creation).
   - Subscribes to Realtime `messages` INSERT (RLS-limited to the viewer's chats), applies incoming messages to list activity, refetches after reconnect; each hook instance uses a unique channel topic (supabase-js reuses channels by topic name).
   - Exposes `markChatRead(chatId, readAt)` and a shared unread total (`useUnreadMessagesTotal`, `useSyncExternalStore`) so the sidebar badge and workspace stay in sync.
3. **Conversation list** (`frontend/src/components/PersistentChatWorkspace.tsx`)
   - Unread badge, last-message preview ("You: …" for own messages), activity timestamp.
   - Clears unread only after the `chat_members.last_read_at` marker is persisted (or confirmed already current).
   - `?new=1` (the sidebar "New chat" button) now focuses the new-conversation search input; the query param is cleared when a profile is selected.
4. **Sidebar badge** (`frontend/src/layout.tsx`)
   - Messages nav entry shows the total unread count (99+ cap), aria-labelled.
5. **New chat prop** (`frontend/src/components/UserSearch.tsx`)
   - Optional `autoFocus` prop focusing the search input.
6. **Tests** (`frontend/test/chatActivity.test.ts`, new; `frontend` script `npm run test`)
   - 7 unit tests: unread counting vs. read marker/own messages, latest-message ordering, realtime de-dupe/own-message/unread rules, read-marker monotonicity, activity sorting + total, preview formatting, timestamp formatting.

### Files changed
- `frontend/src/lib/chatActivity.ts` (new)
- `frontend/test/chatActivity.test.ts` (new)
- `frontend/src/hooks/useChats.ts`
- `frontend/src/components/PersistentChatWorkspace.tsx`
- `frontend/src/components/UserSearch.tsx`
- `frontend/src/layout.tsx`
- `frontend/package.json` (`test` script)
- `HYPERVERSA_MASTER_STATUS.md`

### Verification (executed this session)
- `cd frontend && npm run test` — **PASS** 7/7 (Node 24 type stripping; requires Node ≥ 22.6).
- `cd frontend && npx tsc --noEmit` — **PASS**.
- `cd frontend && npm run lint` — **PASS**.
- `cd frontend && npm run build` — **PASS**.
- `npm --prefix backend test` — **PASS**: 261 tests, 259 pass, 0 fail, 2 skipped (opt-in Socket.IO transport).
- `git diff --check` — **PASS**.
- Loopback HTTP in this environment: works again (EPERM no longer reproduced); backend integration tests ran and passed.

### Not verified / blockers
- Browser journey for unread badges (needs two authenticated Supabase accounts and a deployed schema with `0006` `last_read_at`) — **NOT TESTED**.
- Live Supabase Realtime delivery of `messages` INSERT events across conversations — **NOT TESTED** (no live Supabase session).
- `0012_messaging_unread_view.sql` remains a candidate and was not used or applied.
- Frontend test script is not wired into CI (CI runs Node 20, which lacks TS type stripping).

## Milestone: Notification destinations + post detail route (2026-12-31)

### Implemented
1. **Notification destination resolver** (`frontend/src/lib/notificationTarget.ts`, new, pure)
   - Post-targeted events (`entityType: "post"`, like/comment/reply) → `/post/:id` (validated `^[1-9]\d*$`).
   - User-targeted events (follow, follow_accepted, follow_request) → `/profile/:username` (actor username, URL-encoded).
   - Unknown / missing targets return `null` (rendered without a link, never a dead link).
2. **Post detail page** (`frontend/pages/post.tsx`, new; route `/post/:postId` in `frontend/src/main.tsx`)
   - Loads `GET /posts/:postId` (backend returns 404 for missing **and** inaccessible posts), likes via `getPostLikes`/`togglePostLike`, comments via `getPostComments`/`addPostComment`/`deletePostComment` (delete only for own comments; server is authoritative).
   - Media path is signed on demand through `signPostMedia(post.id)` (viewer authorization re-checked server-side), with one bounded re-sign on image error and a Retry control; never renders raw storage paths.
   - Loading / not-found / error / retry / signed-out (provisioning) states; author links to `/profile/:username`.
3. **Clickable notifications** (`frontend/src/components/PersistentNotifications.tsx`)
   - Rows with a resolvable target wrap their summary in a `Link`; clicking an unread notification marks it read (existing `handleRead`) and navigates. Mark-read/Delete controls unchanged.
   - Type label now replaces all underscores (`follow_accepted` → "follow accepted").
4. **Feed deep links** (`frontend/src/components/PersistentFeed.tsx`)
   - Post titles link to `/post/:id`.
5. **API contract** (`frontend/src/api.ts`)
   - `ApiNotification` now declares `entityType` / `entityId` (already returned by the backend row JSON).
6. **Tests**
   - `frontend/test/notificationTarget.test.ts` (new, 6 tests): post targets, unsafe/missing ids, user targets, missing username, unknown kinds, URL encoding.
   - `backend/test/notifications.test.js`: added assertions that the recipient list exposes `entityType`/`entityId`/`actor.username` (and `null` for system notifications) — the navigation contract.
7. **Route metadata** (`frontend/src/layout.tsx`): `/post` page title.

### Files changed
- `frontend/src/lib/notificationTarget.ts` (new)
- `frontend/test/notificationTarget.test.ts` (new)
- `frontend/pages/post.tsx` (new)
- `frontend/src/main.tsx`
- `frontend/src/components/PersistentNotifications.tsx`
- `frontend/src/components/PersistentFeed.tsx`
- `frontend/src/api.ts`
- `frontend/src/layout.tsx`
- `backend/test/notifications.test.js`
- `HYPERVERSA_MASTER_STATUS.md`

### Verification (executed this session)
- `cd frontend && npm run test` — **PASS** 13/13 (7 chat activity + 6 notification target).
- `cd frontend && npx tsc --noEmit` — **PASS**.
- `cd frontend && npm run lint` — **PASS**.
- `cd frontend && npm run build` — **PASS**.
- `node --test backend/test/notifications.test.js` — **PASS** 1/1 (with new contract assertions).
- `npm --prefix backend test` — **PASS**: 261 tests, 259 pass, 0 fail, 2 skipped (opt-in Socket.IO transport).
- `git diff --check` — **PASS**.

### Not verified / blockers
- Browser journey (notification click → post detail → comment/like/delete; restricted-post 404 view) needs authenticated Supabase accounts — **NOT TESTED**.
- Live Supabase data for notifications/messages remains **UNVERIFIED** from this environment.
- Post detail page intentionally omits owner edit/delete (still available in the feed); no backend changes were made.

## Milestone: Notification destinations + post detail page (2026-12-31)

### Implemented
1. **Notification destination resolver** (`frontend/src/lib/notificationTarget.ts`, new)
   - Maps notification rows to real routes: post-targeted events (`entityType: "post"`, positive integer `entityId`) → `/post/:postId`; user-targeted events (`follow`, `follow_accepted`, `follow_request`, or `entityType: "user"` with an actor username) → `/profile/:username` (username URL-encoded). Unknown kinds return `null` so no dead links render.
2. **Clickable notification rows** (`frontend/src/components/PersistentNotifications.tsx`)
   - Rows with a target render as a `<Link>`; clicking an unread notification marks it read before navigating. Rows without a target render as plain text. Type labels now replace all underscores (`follow accepted`).
   - `ApiNotification` now types `entityType` / `entityId` (already returned by the API).
3. **Post detail page** (`frontend/pages/post.tsx`, new) at `/post/:postId` (`frontend/src/main.tsx`, page title in `frontend/src/layout.tsx`)
   - Loads `GET /posts/:postId` then `GET /posts/:postId/likes` + `/comments`; 404 renders "Post not available" (backend returns 404 for both missing and inaccessible posts so privacy is not disclosed); other failures offer Retry.
   - Shows author (links to `/profile/:username`), title, time, description, tags, location.
   - Media is signed on demand via `GET /posts/:postId/media/sign` (authorization re-checked server-side); one bounded re-sign on image failure, then an error with Retry.
   - Like toggle re-reads the authoritative reactions list; comments list with add form and owner-only delete (server confirms before local removal).
4. **Feed link** (`frontend/src/components/PersistentFeed.tsx`)
   - Post titles in the feed now link to `/post/:postId`.
5. **Contract test** (`backend/test/notifications.test.js`)
   - Asserts the list payload exposes `entityType`, `entityId` and `actor.username` for post notifications, and `null` entity/actor for system notifications.

### Files changed
- `frontend/src/lib/notificationTarget.ts` (new)
- `frontend/test/notificationTarget.test.ts` (new)
- `frontend/pages/post.tsx` (new)
- `frontend/src/main.tsx`
- `frontend/src/layout.tsx`
- `frontend/src/api.ts`
- `frontend/src/components/PersistentNotifications.tsx`
- `frontend/src/components/PersistentFeed.tsx`
- `backend/test/notifications.test.js`
- `HYPERVERSA_MASTER_STATUS.md`

### Verification (executed this session)
- `cd frontend && npm run test` — **PASS** 13/13 (7 chatActivity + 6 notificationTarget).
- `cd frontend && npx tsc --noEmit` — **PASS**.
- `cd frontend && npm run lint` — **PASS**.
- `cd frontend && npm run build` — **PASS**.
- `node --test backend/test/notifications.test.js` — **PASS**.
- `npm --prefix backend test` (node --test test/*.test.js) — **PASS**: 261 tests, 259 pass, 0 fail, 2 skipped (opt-in Socket.IO transport).
- `git diff --check` — **PASS**.

### Not verified / blockers
- Browser journey (notification click → post detail / profile, comment add/delete, media signing) — **NOT TESTED** (no authenticated Supabase session in this environment).
- Live Supabase/remote schema state remains unverified; no remote changes made.
- Group creation remains disabled; migrations untouched.
