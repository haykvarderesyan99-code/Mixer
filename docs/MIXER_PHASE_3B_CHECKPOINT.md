# Mixer Phase 3B — Checkpoint / Handover

**Repo:** `/Users/amalya/Mixer` · **Branch:** `feature/mixer-integration-audit` · **HEAD:** `7108c85`
**State:** Phase 3A + 3B work uncommitted on working tree. **81 modified, 56 untracked, 14 deleted, 0 staged.** No commit/push/deploy. Production SQLite untouched (11 users, 11 unmapped).

## Completed (Phase 3B, this session)
- Social graph backend: `follow.service.js` + `follow.controller.js` + `follow.router.js` — `unfollow`, `followers/:id`, `following/:id`, `status/:id`; `test/socialGraph.test.js` **passes**.
- Personalized feed: `PostService.findFollowingAuthorIds` + `followModel`; `getFeed?scope=following`; `migrations/run-feed-index-migration.js` (+ `test/feedIndexMigration.test.js` **passes**).
- Frontend: `api.ts` feed scope + social-graph calls; `PersistentFeed.tsx` `All|Following` toggle; `pages/profile.tsx` real follower/following counts (replaced hardcoded `24.8K`/`3.1K`).

## Tests (last run)
- `MIXER_SOCKET_TRANSPORT_TEST=1 npm --prefix backend test` → **72/72 pass**
- `npm run lint` → pass · `npm run build` → pass
- audits → 0 vulnerabilities · `git diff --check` → clean

## Files changed (Phase 3B)
Modified: `backend/src/follow/follow.service.js`, `follow.controller.js`, `follow.router.js`, `backend/src/post/post.service.js`, `post.provider.js`, `post.controller.js`, `frontend/src/api.ts`, `frontend/src/components/PersistentFeed.tsx`, `frontend/pages/profile.tsx`, `docs/AI_TASKBOARD.md`, `docs/MIXER_MASTER_IMPLEMENTATION_REPORT.md`.
New: `backend/migrations/run-feed-index-migration.js`, `backend/test/socialGraph.test.js`, `backend/test/feedIndexMigration.test.js`, `docs/MIXER_PHASE_3B_IMPLEMENTATION_REPORT.md`, `docs/MIXER_PHASE_3B_CHECKPOINT.md`.

## Blockers
- Remote Supabase RLS / live Realtime: BLOCKED (no CLI/credentials).
- Authenticated browser QA: not run.
- Pending (Phase 3B continuation): follow-request accept/reject, likes/reactions & saves UI, comment delete ownership, messaging realtime polish, calls/LiveKit mounting, notifications, media/R2, live AI.

## Exact next task
Complete follow-request accept/reject + privacy enforcement on feed/followers; wire like/reaction toggle end-to-end with tests; add comment delete ownership; then messaging realtime and LiveKit CallPanel.

## Do not
Reset/clean Git, delete backups, reset/recreate SQLite, delete the 11 legacy users, commit/push/deploy without authorization, expose secrets.

---

## Continuation checkpoint (privacy semantics reconciliation)

### Feed privacy semantics — RESOLVED
`PostService.findFollowingAuthorIds(userId)` now:
- Reads `Follow.findAll({ where: { from: userId, approved: true } })` (approved relationships only).
- Resolves followed users via `User.findAll({ where: { id: { [Op.in]: followingIds } }, attributes: ["id"] })` and returns `[userId, ...followingIds∩existing]` so **missing user records fail closed** while **approved followers of private accounts still see their posts** (approved follow is precisely the authorization).
- `getFeed?scope=following` catches helper errors and returns **503** ("Feed privacy could not be verified") — fail closed on follow-lookup failure; default `scope=all` untouched.

Confirmed rules (tested via actual HTTP feed responses, `backend/test/feedPrivacy.test.js`):
- Private account + approved follower → posts visible.
- Private account + pending (`approved:false`) follower → NOT visible.
- Own private posts → visible; non-followed users' posts not.
- Relationship removed (`destroy`) → access revoked.
- Follow lookup throws → 503 fail closed.
- Dangling follow rows cannot exist (FK constraint); covered by FK.

### Verification (captured exit codes, 2026-12-20)
| Command | Exit | Result |
|---|---|---|
| `cd backend && node --test test/feedPrivacy.test.js` | 0 | 3 tests, 3 pass |
| `cd backend && MIXER_SOCKET_TRANSPORT_TEST=1 npm test` | 0 | **75 tests, 75 pass, 0 fail, 0 skipped** |
| `npm run lint` | 0 | ESLint clean |
| `npm run build` | 0 | Vite build OK (index 293.84 kB) |
| `npm --prefix backend audit --omit=dev` | 0 | 0 vulnerabilities |
| `npm --prefix frontend audit` | 0 | 0 vulnerabilities |
| `git diff --check` | 0 | clean |

### Still open (honest status)
- `backend/index.js` still contains the legacy `JWT_SECRET` startup block and manual `io.use(...)` legacy-socket branch (duplicate of `createSocketAuthMiddleware`); startup without `JWT_SECRET` currently fails in non-production via the manual block. Needs owner-approved reconciliation before changing (covered by Phase 2A report).
- Follow-request accept/decline endpoints exist (`PATCH /requests/accept/:id`, `/decline/:id`); standalone acceptance tests not yet written.
- Likes (`POST/GET /:postId/likes`), comment delete ownership (`delete-comment.validator`), unapproved-follower rejection semantics on profile route lack dedicated tests.
- Remote Supabase RLS unverified (no CLI/credentials).
- No independent Copilot review performed in this session (quota/handoff).

### Exact next task
Add HTTP regression tests for follow-request accept/decline + private-profile response-body filtering (anonymous, non-follower, unapproved follower, approved follower, owner, follow-lookup failure → 503) and reconcile `backend/index.js` duplicate socket auth only after a failing regression test proves the defect.


---

## Follow requests, likes, comment delete — HTTP regression tests added

`backend/test/followRequestsAndLikes.test.js` (3 HTTP-level tests over isolated real SQLite):
- Follow accept/decline enforce recipient ownership (403 for others), list pending requests for recipient (`requests[].sender.id`), accept flips `approved=true`, re-accept -> 400, decline deletes the request, missing request -> 404.
- Likes: authenticated required (401), toggle creates/removes one row (no duplicates), second toggle toggles off, per-user rows independent (`GET /:postId/likes` lists them).
- Comment delete: non-owner -> 403 and row remains; owner -> 200 and row deleted; missing -> 404.

Full suite after additions: `MIXER_SOCKET_TRANSPORT_TEST=1 npm --prefix backend test` -> **78 passed, 0 failed, 0 skipped (exit 0)**.
