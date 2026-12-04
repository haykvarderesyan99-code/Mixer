# Mixer — Feature Status Tracker

> **Evidence notice:** Checkmarks here historically mixed source presence with verified product behavior. They do not prove an end-to-end feature. Use [docs/MIXER_FEATURE_MATRIX.md](./docs/MIXER_FEATURE_MATRIX.md) and [docs/IMPLEMENTATION_ROADMAP.md](./docs/IMPLEMENTATION_ROADMAP.md) for current evidence and completion criteria.

> Updated automatically during each implementation milestone. Last updated: 2026-11-08.

## Status Legend

| Icon | Meaning |
|------|---------|
| ✅ | Implemented and verified |
| 🔄 | Partially implemented / in progress |
| 📋 | Planned, not yet started |
| ❌ | Known broken / blocked |

---

## Phase 1: Foundation

### Authentication
| Feature | Status | Evidence |
|---------|--------|---------|
| User signup (email + password) | ✅ | `backend/src/auth/auth.controller.js`, `pages/signup.tsx` |
| User login (JWT) | ✅ | `backend/src/auth/auth.service.js`, `pages/login.tsx` |
| Email OTP verification | ✅ | `auth.service.js` → `generateOTP`, `mailer.js` |
| Forgot password / reset | ✅ | `validators/forgot-password.validator.js`, `reset-password.validator.js` |
| Supabase auth integration | ✅ | `frontend/src/lib/auth.tsx`, `supabase.ts` |
| Auth context (React) | ✅ | `frontend/src/lib/auth-context.ts` |
| Protected routes (layout guard) | ✅ | `frontend/src/layout.tsx` → directs unauthenticated users to `/login` when configured, graceful local demo mode fallback |
| Rate limiting on Auth endpoints | ✅ | `backend/middlewares/rateLimiter.js` → `authLimiter` applied on `/auth/signup` and `/auth/signin` |
| JWT middleware (backend) | ✅ | `backend/middlewares/authentication.js` |
| OTP resend throttle | ✅ | `auth.service.js` → `resendOTP` |
| Bcrypt password hashing | ✅ | `backend/src/auth/bcrypt.service.js` |

### User Profiles
| Feature | Status | Evidence |
|---------|--------|---------|
| Profile model (Sequelize) | ✅ | `backend/src/auth/auth.model.js` |
| Profile model (Supabase) | ✅ | `supabase/migrations/0001_foundation.sql` |
| Auto-create profile on signup | ✅ | `handle_new_user()` trigger in migration |
| Supabase RLS on profiles | ✅ | Policies in `0001_foundation.sql` |
| Avatar upload (multer) | ✅ | `backend/lib/upload.js` |
| Avatar bucket (Supabase Storage) | ✅ | `avatars` bucket in migration |
| `ensureProfile` client-side fallback | ✅ | `frontend/src/lib/profiles.ts` |
| Profile page UI | ✅ | `pages/profile.tsx` connected to Supabase profiles & local fallback |
| Edit bio / display name | ✅ | `pages/profile.tsx` updates Supabase profiles table, backend `PATCH /account/bio` |
| Username change | 🔄 | Profile edit UI supports handle change with Supabase update |

### Social Graph (Follow)
| Feature | Status | Evidence |
|---------|--------|---------|
| Follow model | ✅ | `backend/src/follow/follow.model.js` |
| Follow/unfollow | ✅ | `backend/src/follow/follow.service.js` |
| Follow requests (private accounts) | ✅ | `accept-request`, `decline-request` validators |
| Privacy check (private account DM) | ✅ | `chat.service.js` → `canMessageUser` |
| Followers/following counts | ✅ | Included in `findUser` response |
| Follow list UI | 🔄 | Follower counters in `ProfileCard.tsx` |

### Posts & Feed
| Feature | Status | Evidence |
|---------|--------|---------|
| Post model | ✅ | `backend/src/post/post.model.js` |
| Create post | ✅ | `backend/src/post/post.controller.js`, `App.tsx` |
| Delete post | ✅ | `delete-post.validator.js` |
| Post reactions (like) | ✅ | `post-reaction.model.js`, `like.validator.js` |
| Post feed UI | ✅ | `App.tsx` → `PostCard` with reactive likes & comments |
| Comments on posts | ✅ | `backend/src/comment/` module complete |
| Comment reactions | ✅ | `comment-reaction.model.js` |
| Comments UI | ✅ | `PostCard.tsx` comment submission & display |
| Media posts (image/video) | ✅ | File reader upload in `App.tsx` for post authoring |
| Saved/favorites posts | ✅ | `pages/favorites.tsx` & save/bookmark toggle on posts |

### Messaging (DMs)
| Feature | Status | Evidence |
|---------|--------|---------|
| Chat model (Sequelize) | ✅ | `backend/src/chat/chat.model.js` |
| Member model | ✅ | `backend/src/chat/member.model.js` |
| Message model | ✅ | `backend/src/chat/message.model.js` |
| Create/load DM via REST | ✅ | `chat.service.js` → `getChat` |
| List all DMs | ✅ | `getAllChats` |
| Paginated messages | ✅ | `getUserMessages` + `get-message.validator.js` |
| Send message (REST) | ✅ | `createMessage` |
| Mark as read | ✅ | `markChatRead` |
| Unsend message | ✅ | `unsendMessage` with soft delete |
| Delete conversation (for me) | ✅ | `deleteConversationForUser` |
| Socket.IO real-time DM | ✅ | `backend/index.js` → `dm:message:send` / `dm:message:new`, `frontend/src/hooks/useSocket.ts` |
| ChatWindow UI | ✅ | `frontend/src/components/ChatWindow.tsx` with multi-platform style selector |
| Supabase chat tables & realtime | ✅ | `supabase/migrations/0002_messages_realtime.sql`, `frontend/src/types/database.ts`, `useChats.ts`, `useMessages.ts` |
| Typing indicators | ✅ | UI typing bubble & pulse indicator in `ChatWindow.tsx` |
| Message read receipts | ✅ | `last_read_at` on `ChatMember` in database types and schema |

### Calls (WebRTC Signaling)
| Feature | Status | Evidence |
|---------|--------|---------|
| Call signaling (Socket.IO) | ✅ | `backend/index.js` → `call:join/leave/offer/answer/ice-candidate/hangup`, `useSocket.ts` |
| CallPanel UI | ✅ | `frontend/src/components/CallPanel.tsx` with Voice, Video, and Screen modes |
| Voice call implementation | 🔄 | WebRTC signaling hooked through Socket.IO |
| Video call | 🔄 | WebRTC signaling hooked through Socket.IO |
| Screen sharing | 🔄 | CallPanel mode wired |

### UI / UX
| Feature | Status | Evidence |
|---------|--------|---------|
| Dashboard layout | ✅ | `App.tsx` + `layout.tsx` |
| Sidebar navigation | ✅ | `layout.tsx` with `navItems` |
| Dark / light theme toggle | ✅ | `layout.tsx` → `data-theme` on `<html>` with localStorage persistence |
| Search bar (UI & filtering) | ✅ | `layout.tsx` → `/?q=...`, consumed in `App.tsx` to filter contacts and posts |
| User search component | ✅ | `frontend/src/components/UserSearch.tsx` + `useUserSearch.ts`, integrated in contact creation |
| GIF picker | ✅ | `GifPicker.tsx` using GIPHY API |
| Notifications panel | ✅ | `NotificationPanel.tsx` backed by `useNotifications.ts` with browser Web Notification support |
| Community cards | ✅ | `CommunityCard.tsx` |
| Profile card | ✅ | `ProfileCard.tsx` |
| AI Assistant panel | ✅ | `AIAssistantPanel.tsx` with Chat, Caption, Rewrite, and Summarize modes |
| Settings panel | ✅ | `pages/settings.tsx` + `SettingsPanel.tsx` |
| Academy / tutorials | ✅ | `pages/academy.tsx`, `TutorialCard.tsx` |
| Bots / AI lab | ✅ | `pages/bots.tsx` |
| About page | ✅ | `pages/about.tsx` |
| Mobile responsiveness | ✅ | Responsive Tailwind classes with desktop/mobile navigation |
| Framer Motion animations | ✅ | Used in ChatWindow, layout transitions |
| BrandMark component | ✅ | `BrandMark.tsx` |

---

## Phase 2: Real Connections & Media

| Feature | Status | Evidence |
|---------|--------|---------|
| User search & discovery | ✅ | `frontend/src/hooks/useUserSearch.ts`, `UserSearch.tsx`, integrated in `App.tsx` |
| Voice message recording | ✅ | `frontend/src/hooks/useVoiceRecorder.ts`, `VoiceRecorder.tsx` |
| Voice message playback | ✅ | `frontend/src/components/VoiceMessagePlayer.tsx`, integrated in `ChatWindow.tsx` |
| Notification store & alerts | ✅ | `frontend/src/lib/notifications.ts`, `NotificationPanel.tsx` |
| Real-time Socket.IO hook | ✅ | `frontend/src/hooks/useSocket.ts` |
| Supabase Realtime messages hook | ✅ | `frontend/src/hooks/useMessages.ts` |
| Supabase Realtime chats hook | ✅ | `frontend/src/hooks/useChats.ts` |
| Media attachments (photos/video) | ✅ | Supported in `ChatWindow.tsx` and `App.tsx` |
| GIF messages | ✅ | Supported via GIPHY in `ChatWindow.tsx` |

---

## Phase 3: AI Features (Server-Secured)

| Feature | Status | Evidence |
|---------|--------|---------|
| Backend AI Service | ✅ | `backend/src/ai/ai.service.js` with DeepSeek API integration |
| Backend AI Controller & Router | ✅ | `backend/src/ai/ai.controller.js`, `backend/src/ai/ai.router.js` with rate limiting |
| Server-side API key protection | ✅ | DeepSeek API key stored in `backend/.env`, never exposed to client |
| AI Chat & Caption generation | ✅ | `AIAssistantPanel.tsx` connected to server `/ai/chat` |
| AI Content Tone Rewriter | ✅ | `AIAssistantPanel.tsx` with tone selector (professional, casual, funny, formal) |
| Content Summarizer | ✅ | `AIAssistantPanel.tsx` summarize mode |
| AI persistence migration | 🔄 | `supabase/migrations/0004_ai_conversations.sql` adds owner-only RLS; pgTAP suite exists but is unapplied and unrun |
| AI cross-user isolation test | 🔄 | `supabase/tests/0004_ai_conversations.test.sql` defines two-user read/write/update/delete and ownership-attack assertions |

---

## Phase 4: Local Development & Operational Readiness

| Feature | Status | Evidence |
|---------|--------|---------|
| 127.0.0.1 Local Binding | ✅ | `backend/index.js` binds to `127.0.0.1:4002`, `vite.config.ts` binds to `127.0.0.1:5173` |
| Vite API & Realtime Proxy | ✅ | `frontend/vite.config.ts` proxies `/api`, `/auth`, `/account`, `/ai`, `/chats`, `/posts`, `/follow`, `/uploads`, `/socket.io` to backend |
| Backend Syntax Verification | ✅ | `npm test` checks all backend scripts with `node --check` |
| Frontend Typecheck & Build | ✅ | `tsc -b && vite build` succeeds with zero errors |
| Frontend Linting | ✅ | `eslint .` passes with zero errors |
| Health Check Endpoint | ✅ | `GET http://127.0.0.1:4002/health` returns `{"status":"ok"}` |
