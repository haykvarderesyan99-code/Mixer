# Mixer Feature Completion Matrix

**Status vocabulary:** NOT INSPECTED · NOT IMPLEMENTED · PARTIALLY IMPLEMENTED · IMPLEMENTED · TESTED AND PASSING · BLOCKED BY EXTERNAL DEPENDENCY · FAILED · DEFERRED WITH EXPLICIT APPROVAL
**Last updated:** 2026-12-20 · Branch `feature/mixer-integration-audit` · HEAD `7108c85`

## A. Identity and accounts
| Feature | Status | Files / Evidence | Remaining |
|---|---|---|---|
| Registration & login (Supabase Auth) | IMPLEMENTED | frontend `auth.tsx`, `supabase.ts`; node tests | live Supabase unverified |
| Logout & session restore | IMPLEMENTED | `auth.tsx` | live browser unverified |
| Password recovery | PARTIALLY IMPLEMENTED | Supabase Auth client usage | not end-to-end verified |
| Account linking / unlinking | TESTED AND PASSING (backend) | `account-link.router.js`, `identityContract.test.js` | frontend panel built (`AccountLinkPanel.tsx`), live E2E unverified |
| Canonical Supabase UUID identity | TESTED AND PASSING | `identityAuthentication.js`, `identityContract.test.js` | — |
| Legacy numeric mapping | TESTED AND PASSING | `identity.service.js`, `restProvisioning.test.js` | 11 legacy rows preserved |
| Profile editing (bio/theme/avatar) | PARTIALLY IMPLEMENTED | `account.controller.js` | password/email/deletion return 501 |
| Account deletion | NOT IMPLEMENTED | `deleteAccount` → 501 | needs safeguards |
| Privacy settings | TESTED AND PASSING (route) | `middlewares/privacy.js`, `privacy.test.js`; `isAccountPrivate` toggled | response-body cases for some states still to add |
| Session security | TESTED AND PASSING | Supabase JWT verification; `index.js` now uses `createSocketAuthMiddleware()`; startup regression test passes | — |

## B. Social platform
| Feature | Status | Evidence | Remaining |
|---|---|---|---|
| Public/private profiles | PARTIALLY IMPLEMENTED | `privacy.js` applied on `GET /account/:username` | extra body-case regression |
| Followers/following lists | TESTED AND PASSING | `follow.service/controller/router.js`, `socialGraph.test.js` | — |
| Follow / unfollow | TESTED AND PASSING | same | — |
| Follow requests (accept/decline) | TESTED AND PASSING | `followRequestsAndLikes.test.js` | - |
| Blocking/unblocking | TESTED AND PASSING (backend) + IMPLEMENTED (frontend) | `blocking.test.js`; `settings.tsx`, `/blocks` | DM restriction not enforced in chat |
| User discovery / search | PARTIALLY IMPLEMENTED | `account.searchUsers` (`SAFE_USER` only) | relevance/privacy tuning |
| Posts CRUD + pagination | TESTED AND PASSING | `post.service/controller/router.js`, `postsIntegration.test.js`, `feed.test.js` | — |
| Comments create/list | TESTED AND PASSING | `comment.*`, `postsIntegration.test.js` | — |
| Comment delete ownership | TESTED AND PASSING | `delete-comment.validator.js`; `followRequestsAndLikes.test.js` | - |
| Likes/reactions | TESTED AND PASSING (backend) + IMPLEMENTED (frontend build-verified) | `followRequestsAndLikes.test.js`; `api.ts`/`PersistentFeed.tsx` Like toggle | no frontend test runner |
| Saved posts | TESTED AND PASSING (backend) + IMPLEMENTED (frontend) | `savedPosts.test.js`; `favorites.tsx` | no FE test runner |
| Sharing / hashtags / mentions | PARTIALLY IMPLEMENTED | `tags` array on posts | product wiring |
| Stories | NOT IMPLEMENTED (demo only) | `App.tsx` starter stories | — |
| Personalized following feed | TESTED AND PASSING | `getFeed?scope=following`, `feedPrivacy.test.js` | index migration not applied to prod DB |
| Feed pagination | TESTED AND PASSING | `getFeed`, `postsIntegration.test.js` | — |

## C. Messaging
| Feature | Status | Evidence | Remaining |
|---|---|---|---|
| Direct/group messaging persistence | PARTIALLY IMPLEMENTED | `supabaseChatAccess.js`, `socketHandlers.js`, transport tests | live Realtime unverified |
| Realtime delivery | TESTED AND PASSING (local transport) | `socketTransport.test.js` opt-in | deployed unverified |
| Read receipts / typing / presence | TESTED AND PASSING (server socket) + IMPLEMENTED (chat UI build-verified) | `socketTypingPresence.test.js`; `useSocket.ts`, `PersistentChatWorkspace.tsx` | unread counts not implemented |
| Attachments, edit/delete | NOT IMPLEMENTED | — | — |

## D. Audio/video
| Feature | Status | Evidence | Remaining |
|---|---|---|---|
| Call token authorization (LiveKit/TURN) | PARTIALLY IMPLEMENTED | `calls.router.js` | CallPanel not mounted; client SDK missing |
| UI accept/decline/lifecycle | NOT IMPLEMENTED | — | — |

## E. Notifications
| Feature | Status | Evidence |
|---|---|---|
| Persistent notifications | TESTED AND PASSING (backend) + IMPLEMENTED (frontend) | `notifications.test.js`; `PersistentNotifications.tsx` | realtime push + some event emitters pending |

## F. Media
| Feature | Status | Evidence |
|---|---|---|
| Local uploads (multer, MIME/size checks) | IMPLEMENTED | `lib/upload.js`, post/avatar |
| Cloudflare R2 / signed URLs | NOT IMPLEMENTED | no R2 client found |

## G. AI platform
| Feature | Status | Evidence |
|---|---|---|
| DeepSeek provider | IMPLEMENTED BUT UNVERIFIED | `src/ai/*`, no live key |
| Multi-provider registry / routing | TESTED AND PASSING (adapters); live BLOCKED (no keys) | `providers.js`, `aiProviders.test.js` | streaming + conversation persistence not done |
| Persistent AI conversations | PARTIALLY IMPLEMENTED | migration 0004 |
| Demo AI handler in App | FAILED (mock in main flow) | `App.tsx` |

## H. Platform
| Feature | Status | Evidence |
|---|---|---|
| Settings (local) | PARTIALLY IMPLEMENTED | `settings.tsx` localStorage |
| Accessibility/responsive | PARTIALLY IMPLEMENTED | Tailwind UI |
| Monitoring (Sentry) | NOT IMPLEMENTED | — |
| Remote Supabase RLS | BLOCKED BY EXTERNAL DEPENDENCY | no Supabase CLI/credentials |
| Deployment readiness | BLOCKED | Vercel access previously 403 |

## Recent verification (exit-coded)
- `MIXER_SOCKET_TRANSPORT_TEST=1 npm --prefix backend test` → exit 0, **90 pass / 0 fail / 0 skip**.
- `node --test backend/test/feedPrivacy.test.js` → exit 0, 3 pass.
- `npm run lint` exit 0 · `npm run build` exit 0 · backend+frontend `npm audit` 0 vulns · `git diff --check` exit 0.
- SQLite read-only: 11 users, 11 unmapped; integrity ok; feed index present.

## Next implementation tasks (dependency order)
1. Follow request accept/decline HTTP tests + private-profile response-body tests (all states, fail closed 503).
2. Likes persistence/duplicate-safety tests + frontend toggle; comment delete ownership HTTP test + frontend.
3. Saved posts; blocking/unblocking.
4. Reconcile `backend/index.js` legacy `JWT_SECRET`/socket block after failing regression test (owner-approved).
5. Messaging realtime polish; CallPanel mount; notifications; media/R2; multi-provider AI.
