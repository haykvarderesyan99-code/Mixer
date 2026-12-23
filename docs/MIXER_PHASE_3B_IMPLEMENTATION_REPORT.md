# Mixer Phase 3B — Social Graph, Personalized Feed & Persistence: Implementation Report

**Date:** 2026-12-20 · **Repo:** `/Users/amalya/Mixer` · **Branch:** `feature/mixer-integration-audit` · **HEAD:** `7108c85`
**State:** all Phase 3B work uncommitted on the working tree (prior phases preserved). **81 modified, 56 untracked, 14 deleted, 0 staged.** Nothing committed/pushed/deployed; production SQLite untouched.

---

## What was completed this session (Phase 3B)

### Social graph (backend, tested)
- **`src/follow/follow.service.js`** — added `unfollow(from, to)`, `getFollowers(to)` (approved, includes sender as SAFE_USER), `getFollowing(from)` (approved, includes receiver), `getFollowerCount(to)`, `getFollowingCount(from)`, `getFollowStatus(from, to)` → `"none" | "pending" | "following"`.
- **`src/follow/follow.controller.js`** — added `unfollow` (idempotent), `getFollowers`, `getFollowing`, `getStatus`; bound in constructor.
- **`src/follow/follow.router.js`** — mounted `GET /follow/followers/:id`, `GET /follow/following/:id`, `GET /follow/status/:id`, `DELETE /follow/:id` (existing `POST /follow/:id`, accept/reject requests unchanged).
- **Test:** `test/socialGraph.test.js` — isolated real SQLite (temp dir, real models + associations): approved vs pending filtering, 400 invalid id, 401 unauthenticated, followers/following list contents, status `following`/`none`, idempotent unfollow, count drops to 0. **Passes.**

### Personalized feed (backend + migration, tested)
- **`src/post/post.service.js`** — `PostService` now accepts optional `followModel`; added `findFollowingAuthorIds(userId)` (own id + approved follow targets). (Phase 3A's `findPostsByAuthors` reused.)
- **`src/post/post.provider.js`** — passes `models.Follow` into `PostService`.
- **`src/post/post.controller.js`** — `getFeed` supports `?scope=following` (own + followed authors via `findPostsByAuthors`); default `scope=all` unchanged (backward compatible).
- **`migrations/run-feed-index-migration.js`** (new) — additive, idempotent `create index if not exists posts_author_created_idx on Posts(authorId, createdAt)`. **Not executed against production DB.**
- **Test:** `test/feedIndexMigration.test.js` — idempotent re-run + existing row preserved on isolated copy. **Passes.**

### Frontend integration
- **`frontend/src/api.ts`** — `getFeed(limit, offset, scope)` adds `&scope=following`; added `getFollowerCounts`, `getFollowStatus`, `followUser`, `unfollowUser`, and social-graph types.
- **`frontend/src/components/PersistentFeed.tsx`** — added an accessible `All | Following` scope toggle (`role="tab"`), re-fetches accordingly.
- **`frontend/pages/profile.tsx`** — replaced hardcoded follower/following counts (`24.8K`/`3.1K`) with real values from `getFollowerCounts(legacyUserId)` (shows `—` until loaded / on error). This removes a fake-data defect.

---

## Verification evidence (actually executed)
| Command | Result |
|---|---|
| `cd /Users/amalya/Mixer/backend && MIXER_SOCKET_TRANSPORT_TEST=1 npm test` | **PASS — 72 tests, 72 passed, 0 failed, 0 skipped** |
| `cd /Users/amalya/Mixer && npm run lint` | **PASS** |
| `cd /Users/amalya/Mixer && npm run build` | **PASS** (index 293.84 kB, supabase chunk 208.65 kB, App 118.80 kB) |
| `npm --prefix backend audit --omit=dev` | 0 vulnerabilities |
| `npm --prefix frontend audit` | 0 vulnerabilities |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `git diff --check` | PASS |
| SQLite read-only query | `{"total":11,"unmapped":11}` — legacy users preserved |
| Remote RLS | **BLOCKED** (no Supabase CLI/credentials) |
| Browser QA | not run this session |

---

## Remaining work / blockers (not silently ignored)
- **Remote Supabase RLS + live Realtime**: BLOCKED (no CLI/credentials). Local Socket.IO transport tests pass.
- **Follow requests (private accounts)**: models support `approved=false`; accept/reject request endpoints remain to be verified/completed in Phase 3B continuation.
- **Likes/reactions UI, comment replies, saves, shares, hashtags, mentions**: backend models exist for reactions/comment reactions; full product wiring is pending.
- **Messaging realtime polish** (typing/presence/read receipts/unread counts), **calls** (CallPanel mounting, LiveKit client), **notifications**, **media/R2**, **live AI**: still incomplete per Phase 2D/3A status.
- Multiple `localStorage` remnants in `App.tsx` demo branch remain (not the canonical path).

## Exact next Phase 3B task
1. Complete private-account **follow requests** (accept/reject endpoints + tests, privacy enforcement on feed/followers).
2. Wire **like/reaction toggle** (unique-per-user, POST/DELETE) end-to-end in `PersistentFeed` with tests.
3. Add **comment delete** ownership endpoint + test, then extend `PersistentFeed`.
4. Then move to **messaging realtime** (typing/presence/read receipts) and **LiveKit CallPanel**.
