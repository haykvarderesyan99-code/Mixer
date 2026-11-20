# Mixer — Technical Audit

> **Status notice:** This older audit contains claims that were not supported by end-to-end evidence (including that several legacy backend features are production-grade). Do not use it as the current implementation status. The source-validated [MIXER_FEATURE_MATRIX.md](./MIXER_FEATURE_MATRIX.md), [MIXER_SECURITY_CHECKLIST.md](./MIXER_SECURITY_CHECKLIST.md), and [MIXER_GAP_AUDIT.md](./MIXER_GAP_AUDIT.md) supersede those claims; `WORKING` requires persisted data, authorization, error handling, responsive UX, and integration tests.

> Comprehensive audit of the Mixer codebase. Performed: 2026-11-04.

## Executive Summary

The Mixer codebase is a **well-structured social platform starter** with solid foundational architecture. The backend is production-grade for auth, posts, comments, follows, and DM chat. The frontend dashboard exists and is visually complete but is largely powered by mock/static data. The primary gap is **wiring the frontend to real data sources** (backend REST API + Socket.IO + Supabase).

**Overall health**: 🟡 Good bones, needs integration work.

---

## Architecture Assessment

### Backend (Node.js + Express + Sequelize)

**Strengths:**
- Clean module separation: each feature has `model.js`, `service.js`, `controller.js`, `router.js`, `provider.js`
- Service layer is well-abstracted — controllers are thin
- JWT auth with bcrypt hashing (cost factor via bcrypt v6 default = 12)
- OTP verification with throttle/expiry logic
- Socket.IO with JWT middleware — no anonymous connections
- Soft delete on messages (`deletedAt` field, paranoid mode)
- Transaction support for chat creation (`sequelize.transaction`)
- Privacy enforcement: private accounts can only be DM'd by approved followers
- Proper CORS configuration with allowlist (not wildcard)
- Graceful error handling middleware
- OpenAPI/Swagger documentation via YAML

**Weaknesses / Risks:**
- No rate limiting on auth endpoints — OTP brute force risk
- No request size limit middleware — potential DoS
- No input sanitization beyond custom validators
- SQLite for development only — no migration files for schema changes
- No test suite
- Email (nodemailer) may fail silently if SMTP not configured
- `script.js` in root appears to be an accidental leftover (cleanup needed)
- `package.json` root has corrupted footer text: `git filter-repo --path backend/.env --invert-paths` appended twice

**Models:**
| Model | Associations | Paranoid | Notes |
|-------|-------------|---------|-------|
| User | hasMany Post, Follow (as sender/receiver), Member | Yes | Privacy field `isAccountPrivate` |
| Follow | belongsTo User (sender, receiver) | No | `approved` boolean |
| Post | belongsTo User, hasMany PostReaction, Comment | No | `media`, `mediaType` fields |
| PostReaction | belongsTo Post, User | No | |
| Comment | belongsTo Post, User, hasMany CommentReaction | No | |
| CommentReaction | belongsTo Comment, User | No | |
| Chat | hasMany Member, Message | No | |
| Member | belongsTo Chat, User | No | `lastReadAt` for read receipts |
| Message | belongsTo Chat, User (as sender) | Yes | Soft-deleted unsent messages |

### Frontend (React 19 + TypeScript + Vite)

**Strengths:**
- TypeScript throughout (strict mode in tsconfig)
- Clean component decomposition (ChatWindow, PostCard, ProfileCard, etc.)
- React Router v7 with `createBrowserRouter`
- Supabase client properly configured with graceful fallback when not configured
- Auth context (session, user, loading, signOut) accessible everywhere
- GIF picker integrated via GIPHY API
- Framer Motion animations
- Tailwind v4 with `@tailwindcss/vite` plugin
- Multi-theme support (dark/light) via CSS data attribute
- State persistence via `localStorage` for workspace state

**Weaknesses / Risks:**
- `App.tsx` is very large (~600+ lines) — needs to be split
- Most data is static/mock — no real API calls in the dashboard
- `socket.io-client` is installed but not used in the frontend yet
- `src/api.ts` has limited actual API calls implemented
- Pages like `bots.tsx`, `about.tsx`, `academy.tsx` are essentially stubs
- No error boundaries
- No loading skeletons
- No offline handling
- `starterContacts` hardcoded in `App.tsx` — not from real users
- Notifications are mock data
- Communities are mock data
- Posts in feed are mock data

### Supabase Integration

**Strengths:**
- Database types defined in `frontend/src/types/database.ts`
- `loadChats` and `loadMessages` helpers in `frontend/src/lib/chat.ts`
- `fetchProfile` and `ensureProfile` in `frontend/src/lib/profiles.ts`
- Supabase auth properly hooked into React via `AuthProvider`
- RLS policies on all Supabase tables
- Storage bucket for avatars with per-user path policies
- Auto-profile creation trigger on new user signup

**Weaknesses / Risks:**
- `frontend/src/lib/chat.ts` helpers not called anywhere in the UI
- Supabase real-time subscriptions not set up
- No error handling in `loadChats` / `loadMessages` for UI
- Supabase URL is hardcoded in `.env.example` — could be rotated if exposed

---

## Security Assessment

| Item | Status | Risk |
|------|--------|------|
| JWT secret guarded | ✅ | Low — env var, dev fallback only |
| Passwords hashed (bcrypt) | ✅ | Low |
| SQL injection prevention | ✅ | Low — Sequelize parameterized queries |
| XSS prevention | 🟡 | Medium — React auto-escapes, but file content not validated |
| CORS configured | ✅ | Low — allowlist-only |
| Socket.IO auth | ✅ | Low — JWT required |
| Rate limiting | ❌ | High — no rate limits on /auth endpoints |
| File upload validation | 🟡 | Medium — multer configured but MIME type check needed |
| Input sanitization | 🟡 | Medium — validators exist but no HTML stripping |
| HTTPS enforcement | 📋 | N/A — dev only, needs reverse proxy for prod |
| Secrets in git history | ❌ | High — historical `.env` commit (scrub needed) |
| `.env` gitignored | ✅ | Low — currently gitignored |

---

## Performance Assessment

| Item | Status | Notes |
|------|--------|-------|
| React 19 concurrent features | ✅ | `startTransition` used in App.tsx |
| Bundle size | 🟡 | Unknown — needs measurement; GIPHY adds weight |
| Image optimization | 📋 | No image optimization pipeline |
| Code splitting | 📋 | No lazy loading of routes |
| SQLite performance | ✅ | Fine for dev, not suitable for production scale |
| Pagination | ✅ | Messages paginated (default limit 50) |
| DB indexes | 📋 | No explicit indexes defined in models |

---

## Code Quality

| Metric | Assessment |
|--------|-----------|
| TypeScript coverage | 🟢 All frontend code is typed |
| ESLint config | 🟢 Strict rules configured |
| Component size | 🔴 `App.tsx` is too large |
| Backend test coverage | 🔴 0% — no tests exist |
| Frontend test coverage | 🔴 0% — no tests exist |
| Documentation | 🟡 OpenAPI docs exist, inline docs sparse |
| Dead code | 🟡 `script.js` root file is dead code |
| Environment hygiene | 🔴 Historical `.env` in git history |

---

## Recommendations (Priority Order)

### Immediate (Critical)
1. **Add rate limiting** to `POST /auth/signup`, `POST /auth/signin`, `POST /auth/forgot-password`
   - Use `express-rate-limit` package
   - 10 requests/minute for auth endpoints

2. **Scrub git history** of `backend/.env`
   - `git filter-repo --path backend/.env --invert-paths`
   - Rotate the JWT secret and any email credentials

3. **Fix `package.json` root** — remove the accidentally appended git command text

4. **Add request size limits** to Express: `express.json({ limit: '1mb' })`

### Short-term (High Priority)
5. **Connect ChatWindow to Socket.IO** — biggest user-facing gap
6. **Wire post feed to backend API** — replace `initialPosts` with real data
7. **Wire profile page to Supabase** — users need to see/edit their real profile
8. **Implement user search** — discovery is fundamental

### Medium-term
9. **Add database indexes** on frequently queried columns (userId, chatId, createdAt)
10. **Split `App.tsx`** into smaller page-scoped modules
11. **Add error boundaries** to all page-level components
12. **Add loading skeletons** for async data
13. **Write tests** — start with backend service unit tests (vitest)

### Long-term
14. **Implement push notifications** via Web Push API
15. **PWA manifest** + service worker for offline support
16. **SEO meta tags** for public pages
17. **Switch SQLite to PostgreSQL** for production
18. **Add E2E tests** (Playwright)

---

## File Inventory

| Path | Size | Purpose |
|------|------|---------|
| `backend/index.js` | ~170 lines | App entrypoint, Socket.IO events |
| `backend/src/auth/auth.service.js` | ~80 lines | Auth business logic |
| `backend/src/chat/chat.service.js` | ~270 lines | Chat/DM business logic |
| `frontend/src/App.tsx` | ~600+ lines | Main dashboard (needs splitting) |
| `frontend/src/layout.tsx` | ~180 lines | Navigation shell |
| `frontend/src/components/ChatWindow.tsx` | ~120 lines | Chat UI |
| `supabase/migrations/0001_foundation.sql` | ~130 lines | Profiles + storage |

---

## Next Implementation Steps

1. Install `express-rate-limit` in backend
2. Create `frontend/src/hooks/useSocket.ts` — Socket.IO connection hook
3. Create `frontend/src/hooks/useMessages.ts` — Supabase real-time message subscription
4. Update `ChatWindow.tsx` to use real messages
5. Build `frontend/pages/profile.tsx` with Supabase profile data
6. Create `frontend/src/lib/api.ts` wrappers for backend REST calls
7. Add `frontend/src/components/UserSearch.tsx`
8. Connect `NotificationPanel.tsx` to real events via Supabase real-time

