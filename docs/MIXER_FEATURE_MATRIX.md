# Mixer — Comprehensive Feature Functionality Matrix

> **Implementation follow-up:** The Supabase AI bearer-token guard and request bounds have unit coverage only; provider calls and live JWT/JWKS configuration remain untested. The `0003_chat_authorization.sql` direct-chat/RLS foundation and negative pgTAP cases are present but unapplied and unrun. Current frontend messaging/feed flows remain local/demo behavior; these backend changes do not make those flows end-to-end. Use [IMPLEMENTATION_ROADMAP.md](./IMPLEMENTATION_ROADMAP.md) for phase completion criteria.

> **Current validation (2026-11-20):** `npm test` passed (11 backend tests, frontend production build, and frontend lint); `cd frontend && npx tsc --noEmit` passed. Root `npm audit` reports zero advisories. Backend `npm audit` reports 10 advisories (1 critical, 5 high, 2 moderate, 2 low); proposed remediation requires breaking upgrades. PostgreSQL/RLS tests and live provider/auth integrations were not run because Supabase CLI, `psql`, and Docker are unavailable.

> **Audit Standard:** Empirical Verification (Static Code Analysis, AST Inspection & Dynamic Testing)  
> **Source re-validation:** November 12, 2026. This repository review was static except for the build/lint/syntax checks recorded below; no live provider, browser, or RLS integration tests were run. The addendum at the end supersedes earlier claims of live verification.
> **Classification Key:**
> - **WORKING:** End-to-end behavior verified against its target service in this audit. No live provider-backed product feature qualified for this label.
> - **PARTIALLY WORKING:** Partially wired; components or endpoints exist but lack full integration.
> - **MOCK:** Operates on hardcoded or `localStorage` data with no backend persistence.
> - **BROKEN:** Code exists but crashes or throws runtime/authorization errors.
> - **MISSING:** Not implemented in UI, backend, or database schema.
> - **NOT TESTED:** Implementation exists but has not been verified in a live integration test.
> - **NOT WIRED / LEGACY:** A component or old backend path exists but is not connected to the active product flow.
> - **UI ONLY:** Presentation exists without the underlying persisted feature behavior.
> - **SOURCE IMPLEMENTED:** Relevant source branch exists but runtime behavior has not been exercised.
> - **SCHEMA ONLY:** Database structure exists without a connected application flow.
> - **VERIFIED (CURRENT):** The named local check was actually run in this audit; this does not imply live integration.

> **Evidence rule:** A component or SDK call in source proves implementation intent, not successful end-to-end behavior. Treat prior “WORKING” labels as unverified where the source-validation addendum says so.

---

## 1. Authentication & Identity

| Feature | Classification | Evidence & Current Code Path | Technical Notes / Blocker |
|---|---|---|---|
| **Email/Password Signup** | **NOT TESTED** | `frontend/pages/signup.tsx` -> `frontend/src/api.ts` -> `supabase.auth.signUp()` | Code path exists; checked-in publishable key is a placeholder, so live account creation was not verified. |
| **Email/Password Login** | **NOT TESTED** | `frontend/pages/login.tsx` -> `frontend/src/api.ts` -> `supabase.auth.signInWithPassword()` | Code path exists; no configured Supabase login was tested. |
| **Logout & Session Termination** | **NOT TESTED** | `frontend/src/layout.tsx` -> `useAuth().signOut()` -> `supabase.auth.signOut()` | Source invokes Supabase sign-out and navigates; live session revocation was not tested. |
| **Protected Route Navigation Guard** | **PARTIALLY WORKING** | `frontend/src/layout.tsx` has a client-side redirect effect | Nested routes redirect when Supabase is configured; local demo mode is permitted and this is not a server-side authorization boundary. |
| **Phone Number Verification** | **MISSING** | No phone OTP verification logic exists in `frontend/` or `backend/`. Static text `"+1 555 0142"` in `profile.tsx`. | Requires Supabase Phone Auth (Twilio/MessageBird provider) or custom SMS gateway. |
| **Email OTP Verification** | **LEGACY / NOT WIRED** | `backend/src/auth/auth.service.js` has OTP helpers; Supabase signup uses its Auth flow. | No Express `/auth/verify` route is registered; whether Supabase email confirmation is enabled was not verified. |
| **Password Reset / Forgot Password** | **MISSING** | Validators exist in `backend/src/auth/validators/forgot-password.validator.js`, but routes are absent. | UI has no "Forgot Password" page; Supabase `resetPasswordForEmail()` needs frontend wiring. |
| **Two-Factor Authentication (2FA)** | **MOCK** | `frontend/pages/settings.tsx` lines 58-63 | "Enable 2FA" button has no click handler or TOTP flow. |

---

## 2. User Profiles & Social Graph

| Feature | Classification | Evidence & Current Code Path | Technical Notes / Blocker |
|---|---|---|---|
| **Profile Display** | **NOT TESTED** | `frontend/pages/profile.tsx` -> `supabase.from('profiles').select()` | Supabase query and local demo defaults exist; live fetch was not verified. |
| **Profile Editing (Bio, Name, Handle)** | **PARTIALLY WORKING** | `frontend/pages/profile.tsx` -> `supabase.from('profiles').update()` | Save handler calls Supabase when configured but also writes local state; no live update was tested. |
| **Profile Avatar Upload (Cloud)** | **NOT TESTED** | `frontend/pages/profile.tsx` -> `supabase.storage.from('avatars').upload()` | Source flow exists; configured Supabase storage and live upload were not tested. |
| **Profile Avatar Upload (Express)** | **LEGACY / NOT WIRED** | `backend/src/account/account.router.js` -> `upload.single('profile-pic')` | Stores files on local disk and is not connected to the active Supabase profile flow. |
| **Follow / Unfollow System** | **LEGACY / NOT WIRED** | `backend/src/follow/follow.service.js` (Sequelize) | Express endpoints exist, but the active frontend does not call them; displayed counts are static. |
| **Follow Requests (Private Accounts)** | **LEGACY / NOT WIRED** | `backend/src/follow/validators/accept-request.validator.js` | Backend code exists in Sequelize, but there is no UI inbox or Supabase schema/policy. |
| **User Search by Username / Name** | **NOT TESTED** | `frontend/src/components/UserSearch.tsx` -> `useUserSearch.ts` -> Supabase ILIKE query | Query path has a result limit and debounce; no configured live project was tested. Selection only fills a local contact form. |

---

## 3. Direct & Group Messaging

| Feature | Classification | Evidence & Current Code Path | Technical Notes / Blocker |
|---|---|---|---|
| **Direct Messaging UI** | **MOCK** | `frontend/src/components/ChatWindow.tsx` rendered by `App.tsx` | Styled interaction uses starter contacts and browser-local messages; it is not connected to a live chat service. |
| **Direct Messaging Persistence (Supabase)** | **NOT WIRED** | `frontend/src/hooks/useMessages.ts`, `useChats.ts`, `supabase/migrations/0002_messages_realtime.sql` | Schema/hooks exist, but `App.tsx` does not use them and no frontend chat/message insert was found. RLS has blocking authorization defects. |
| **Direct Messaging Persistence (Express)** | **LEGACY / NOT WIRED** | `backend/src/chat/chat.service.js` (Sequelize SQLite) | Uses numeric IDs and a separate JWT; not connected to Supabase-authenticated frontend. |
| **Realtime DM Delivery (Supabase)** | **NOT WIRED** | `useMessages.ts` subscribes to `postgres_changes` on `messages` table | Hook is not used by `App.tsx`; chat RLS must be corrected and live-tested before wiring. |
| **Realtime DM Delivery (Socket.IO)** | **BROKEN** | `backend/index.js` lines 98-115 -> `io.use()` | Token validation rejects Supabase JWTs with `Unauthorized`. |
| **Group Messaging (3+ members)** | **MOCK** | `App.tsx` lines 385-400 (`state.createMode === 'group'`) | Creates a simulated contact entry in `localStorage`. No group chat schema exists. |
| **Message Editing** | **MISSING** | `messages` schema has `updated_at`, but UI has no inline edit mode or update action. | Needs `onEditMessage` in `ChatWindow.tsx`. |
| **Message Soft Deletion / Unsend** | **NOT WIRED** | `backend/src/chat/chat.service.js` (`unsendMessage()`) & Supabase schema (`deleted_at`) | Legacy/schema code exists; no corresponding active UI action is connected. |
| **Typing Indicators** | **MOCK** | `ChatWindow.tsx` lines 183-192 | Displays typing pulse animation if `contact.typing === true`, but no realtime event is transmitted. |
| **Read Receipts** | **SCHEMA ONLY** | `chat_members.last_read_at` in Supabase schema and database types | No live update on conversation focus or receipt UI was found. |

---

## 4. Media & Rich Content

| Feature | Classification | Evidence & Current Code Path | Technical Notes / Blocker |
|---|---|---|---|
| **Voice Message Recording** | **NOT TESTED** | `frontend/src/hooks/useVoiceRecorder.ts` & `VoiceRecorder.tsx` | Browser `MediaRecorder` implementation exists; no browser/device compatibility test was performed. |
| **Voice Message Playback** | **NOT TESTED** | `frontend/src/components/VoiceMessagePlayer.tsx` | Playback UI exists; no persisted media or browser playback test was performed. |
| **Voice Message Cloud Persistence** | **MOCK** | Audio saved as local blob URLs in `App.tsx` state | No Supabase media upload or durable message record is wired. |
| **GIF Picker & Selection** | **PARTIALLY WORKING** | `frontend/src/components/GifPicker.tsx` (@giphy/react-components) | SDK code and visible “Powered By GIPHY” text exist; only a placeholder key is supplied and live API/attribution compliance was not tested. |
| **Emoji Reactions (Quick Emojis)** | **MOCK** | `ChatWindow.tsx` quick emoji buttons | Appends emoji text to the local composer; no reaction/persistence feature is implemented. |
| **Image & Video Chat Attachments** | **MOCK** | `ChatWindow.tsx` file input -> `App.tsx` `handleAttachment()` | Reads files as in-memory Data URIs; no durable media upload/message persistence exists. |

---

## 5. Social Feed, Stories & Communities

| Feature | Classification | Evidence & Current Code Path | Technical Notes / Blocker |
|---|---|---|---|
| **Post Feed (Viewing)** | **MOCK** | `App.tsx` renders `initialPosts` static array in state | Does not fetch from any backend or database feed endpoint. |
| **Post Feed (Creation)** | **MOCK** | `App.tsx` `handleCreatePost()` adds post to React state/localStorage | Backend `POST /posts` exists in Sequelize, but is not called by the frontend form. |
| **Post Likes & Comments** | **MOCK** | `PostCard.tsx` handles likes and comments via in-memory React state | Backend `postRouter` and `commentRouter` exist in Express, but are disconnected from UI. |
| **Stories (Ephemeral Content)** | **MOCK** | `App.tsx` lines 122-126 & 694-715 (`initialStories`) | Stores stories in React state; disappears on page refresh; no 24-hour TTL logic. |
| **Favorites / Saved Posts** | **MOCK** | `frontend/pages/favorites.tsx` | Saves and unsaves in React component state; no persistence. |
| **Communities Display** | **MOCK** | `frontend/src/components/CommunityCard.tsx` | Static cards with hardcoded member counts ("5.4K", "3.1K"). |
| **Community Creation** | **MOCK** | `App.tsx` lines 385-400 (`state.createMode === 'community'`) | Appends mock contact with role "Community channel" to `state.contacts`. |
| **Channels within Communities** | **MISSING** | No schema, models, or UI components exist for multi-channel servers. | Needs Discord/Slack-style category/channel data structure. |

---

## 6. Artificial Intelligence (Mixer AI / DeepSeek)

| Feature | Classification | Evidence & Current Code Path | Technical Notes / Blocker |
|---|---|---|---|
| **Server-Side AI Gateway** | **SOURCE IMPLEMENTED / NOT LIVE-TESTED** | `backend/src/ai/ai.service.js`, `ai.controller.js`, `ai.router.js`, `backend/middlewares/supabaseAuthentication.js` | Supabase access-token checks and bounded user/assistant-only input are implemented and unit-tested; live JWKS/provider behavior, shared quotas, token accounting, and multi-provider routing are not verified or implemented. |
| **DeepSeek Chat Inference** | **NOT TESTED** | `backend/src/ai/ai.service.js` | Provider call exists; no backend key is configured in the checked-in environment and no live inference was tested. |
| **Graceful Unconfigured Fallback** | **SOURCE IMPLEMENTED** | `backend/src/ai/ai.service.js` | Source returns an echo-style placeholder when no key is configured; runtime behavior was not separately tested. |
| **AI Studio Panel (Chat, Caption, Rewrite, Summarize)** | **NOT TESTED** | `frontend/src/components/AIAssistantPanel.tsx` | Component calls `/ai/chat`; end-to-end provider behavior/configuration was not verified. |
| **AI Post Generation into Feed** | **MOCK** | `App.tsx` `handleGenerateAi()` | Feed callback creates canned content from the prompt; it does not publish the assistant's returned answer. |
| **Bots & AI Lab Page** | **MOCK** | `frontend/pages/bots.tsx` | Renders mockup cards with local string concatenation. Not wired to backend AI service. |

---

## 7. Calls, Media Streaming & Location

| Feature | Classification | Evidence & Current Code Path | Technical Notes / Blocker |
|---|---|---|---|
| **Camera & Microphone Local Capture** | **NOT TESTED** | `frontend/src/components/CallPanel.tsx` | `getUserMedia()` implementation exists; no camera/microphone browser test was performed. |
| **WebRTC 1-to-1 P2P Signaling** | **BROKEN** | `CallPanel.tsx` connects to Socket.IO backend | Blocked because Socket.IO rejects Supabase authentication tokens. |
| **Mute & Camera Toggle Controls** | **NOT TESTED** | `CallPanel.tsx` local track toggles | Source toggles media-track enabled state; no live call/device test was performed. |
| **Screen Sharing** | **MOCK** | `App.tsx` has a `"Screen"` mode branch; `CallPanel` only accepts Voice/Video | The branch displays a placeholder “ready” message; no `getDisplayMedia()` capture or sharing exists. |
| **Group Audio / Video Calls** | **MISSING** | No SFU / LiveKit architecture implemented. | Mesh WebRTC cannot scale past 2-3 participants. |
| **Location Sharing / Geolocation** | **MISSING** | A legacy post model has a string `location` column | Frontend has no location picker, GPS integration, or live map display. |

---

## 8. Academy, Education & Content

| Feature | Classification | Evidence & Current Code Path | Technical Notes / Blocker |
|---|---|---|---|
| **Mixer Academy UI** | **UI ONLY** | `frontend/pages/academy.tsx` | Static presentation exists; no course/progress backend or interactive lesson flow is present. |
| **Interactive Tutorial Progress** | **MOCK** | Static progress bars (82%, 64%, 48%) in `academy.tsx` | Clicking tutorial cards does not launch lessons or track completion in DB. |
| **About Page** | **UI ONLY** | `frontend/pages/about.tsx` | Static page exists; route remains inside the signed-in `Layout` when Supabase is configured. |

---

## 9. Settings, Privacy & Account Management

| Feature | Classification | Evidence & Current Code Path | Technical Notes / Blocker |
|---|---|---|---|
| **Theme Customization (Dark / Light)** | **SOURCE IMPLEMENTED** | `frontend/src/layout.tsx` -> `document.documentElement.dataset.theme` | Toggles and persists `mixer-theme` in `localStorage`; no browser test was performed. |
| **Account Privacy Toggle (Public/Private)** | **MOCK** | `backend/src/account/account.controller.js` has `setAccountPrivacy` | Settings toggle only changes local state; no Supabase privacy field/policy exists. |
| **User Blocking Management** | **MOCK** | `frontend/pages/settings.tsx` lines 32-48 | Reads and writes blocked user list to `localStorage`. |
| **Export Personal Data** | **MISSING** | `frontend/pages/settings.tsx` | No data-export action or download implementation was found. |
| **Password Change Form** | **MOCK** | "Update password" button in `settings.tsx` is an empty stub. | Needs integration with Supabase `supabase.auth.updateUser({ password })`. |
| **Account Deletion** | **MOCK** | `settings.tsx` clears `localStorage` and reloads; backend controller returns static text. | Does not delete user record in Supabase or SQLite. |

---

## 10. SEO, Performance & Production Readiness

| Feature | Classification | Evidence & Current Code Path | Technical Notes / Blocker |
|---|---|---|---|
| **TypeScript Compilation** | **VERIFIED (CURRENT)** | `npm run build` | Passed on November 12, 2026; also emits a large-chunk warning. |
| **ESLint Static Analysis** | **VERIFIED (CURRENT)** | `npm run lint` | Passed on November 12, 2026. |
| **Vite Proxy & Local Binding (127.0.0.1)** | **SOURCE IMPLEMENTED** | `frontend/vite.config.ts` & `backend/index.js` | Local proxy is configured; production deployment behavior was not tested. |
| **Code Splitting & Lazy Loading** | **MISSING** | `frontend/src/main.tsx` statically imports all 10 page routes | Generates single 827 kB bundle (`index-Bm4fCiQh.js`). |
| **SEO Meta Tags (Open Graph, Twitter)** | **MISSING** | `frontend/index.html` only contains a basic `<title>` tag | No `og:title`, `og:description`, `og:image`, or meta descriptions. |
| **PWA Web App Manifest & Service Worker** | **MISSING** | No `manifest.json` or service worker registered | App cannot be installed as standalone PWA or run offline. |
| **Docker & Deployment Containerization** | **MISSING** | No `Dockerfile` or `docker-compose.yml` in repository | Cannot be deployed via standard container orchestration without configuration. |

---

## 11. Source Validation Addendum (November 12, 2026)

### Verified checks versus unverified product behavior

- **Verified in this workspace:** `npm run build` succeeds, including `tsc -b`; `npm run lint` succeeds; `npm test` passes the backend JavaScript syntax check and reruns the frontend build/lint.
- **Not verified:** Supabase signup/login/session/profile calls, RLS behavior, storage access, GIPHY/DeepSeek requests, email/SMS delivery, Socket.IO transport, calls on real networks, or any production deployment.
- The production frontend build currently emits one **827.20 kB** JavaScript chunk (**247.72 kB gzip**) and a >500 kB chunk warning. The earlier baseline is reproducible, but the stated post-splitting size estimates are projections, not measured outcomes.

### Corrections to feature classifications

| Area | Source-validated status |
|---|---|
| Auth | Signup/login call Supabase Auth in source, but the checked-in publishable key is a placeholder and no local frontend env file is present. These flows are **NOT TESTED** against a live Supabase project. The parent `Layout` performs a client-side redirect when configured; it is not a loader/server-side guard. |
| Profile | Profile fetch/update/avatar storage calls exist, but no configured live Supabase test was run. The phone number and profile statistics are hardcoded display data. |
| Messaging | The visible chat UI uses starter contacts and browser-local `localStorage`; sends add local entries and a fabricated timeout reply. `useChats`/`useMessages` exist but are not used by `App.tsx`; no frontend message/chat insert was found. Classify live messaging as **MOCK / NOT WIRED**, not working. |
| Calls | Local media capture code exists, but Supabase access tokens are rejected by the legacy Socket.IO JWT verifier. No TURN service exists; the screen-share branch is a placeholder; group calls are absent. |
| Social feed/stories | Posts, likes, saves, stories, and feed AI callback are local state/localStorage. Story expiry and remote persistence are absent. The Favorites page is a static local sample. |
| Communities/groups/channels | The create form adds a fake local contact. `CommunityCard` renders static content; there are no community/group/channel tables, routes, or membership/role policies. |
| Follow/comments | Legacy Express routes/models are not wired to the active Supabase-authenticated frontend. No matching Supabase migrations/RLS policies exist. |
| AI | `AIAssistantPanel` calls the backend, but its routes have no authentication and the checked-in backend env does not configure DeepSeek. The fallback is an echo, not inference. `pages/bots.tsx` generates a hardcoded preview; App's AI feed callback also creates canned text rather than posting the API response. |
| GIPHY | Component code uses GIPHY SDK and shows “Powered By GIPHY”; the example key is a placeholder, and live requests/attribution-policy compliance were not tested. Selecting a GIF only stores a URL in local demo message state. |
| Notifications | Notifications are an in-memory module-level cache. The presence channel is a demo proxy; there is no notifications table or durable notification event flow. |
| Settings/account | Theme is persisted locally. Privacy, notification preferences, and block list are local-only. Password-change/2FA buttons have no handlers. The settings page does not implement a data export, despite an earlier matrix claim. Account deletion controller returns a static success response without deleting the Supabase identity. |
| Academy/search | Academy is a static UI with sample progress; it does not track tutorial progress. Profile search calls Supabase when configured, but selecting a result only fills the local fake-contact form. |
| Phone/recovery | No phone verification exists; phone display is sample text. No password-recovery route or UI is registered. Legacy OTP/forgot/reset validators do not constitute a usable recovery flow. |

For the complete backend router and frontend route inventory, see [MIXER_DEPLOYMENT_PLAN.md](./MIXER_DEPLOYMENT_PLAN.md).
