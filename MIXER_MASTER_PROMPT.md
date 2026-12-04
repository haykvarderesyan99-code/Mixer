# Mixer — Master Product Prompt

> Single source of truth for Mixer's vision, architecture, feature roadmap, and engineering requirements. All agents, engineers, and collaborators should reference this document.

---

## 1. Product Vision

**Mixer** is a **premium social operating system** — a unified hub where people connect, create, and build communities. It combines the best of modern social apps (Telegram, Discord, Twitter/X, BeReal) into a single polished experience with:

- Real-time direct messaging (DMs) and group chats
- Communities with public channels
- AI-powered features (captions, chat assistant, content generation)
- Multimedia: photos, videos, GIFs, voice messages
- Voice and video calls with screen sharing
- Personalized feeds with posts, reactions, and comments
- Stories (ephemeral content)
- Academy (interactive tutorials)
- Bots and AI integrations
- Cross-platform presence indicators

**Design language**: Dark, premium, glassmorphic. Rounded panels (28-32px radius), indigo-to-pink gradients, Tailwind CSS v4.

---

## 2. Technology Architecture

### Frontend
| Technology | Version | Purpose |
|-----------|---------|---------|
| React | 19 | UI framework |
| TypeScript | 6 | Type safety |
| Vite | 8 | Build tool |
| Tailwind CSS | 4 | Utility-first styling |
| react-router-dom | 7 | Client-side routing |
| Framer Motion | 11 | Animations |
| Supabase JS | 2 | Auth + DB client |
| Socket.IO client | 4 | Realtime |
| Axios | 1 | REST API client |
| React Hook Form | 7 | Forms |
| GIPHY React | 10 | GIF picker |

### Backend
| Technology | Version | Purpose |
|-----------|---------|---------|
| Node.js | 20+ | Runtime |
| Express | 5 | HTTP server |
| Sequelize | 6 | ORM |
| SQLite | 5 | Dev database |
| Socket.IO | 4 | Realtime server |
| JWT | 9 | Token auth |
| bcrypt | 6 | Password hashing |
| Multer | 2 | File uploads |
| Nodemailer | 7 | Email (OTP, verification) |
| swagger-ui-express | 5 | API docs |

### Database / Cloud
| Technology | Purpose |
|-----------|---------|
| Supabase (PostgreSQL) | Profiles, chats, messages, storage |
| SQLite (dev) | Auth users, posts, follows, comments |
| Supabase Storage | Avatar/media buckets |
| Supabase Auth | User authentication (email+password, OAuth) |

---

## 3. Feature Roadmap

### Phase 1: Foundation ✅ (Complete)
- Express + Sequelize backend setup
- JWT auth (signup, login, verify, forgot/reset password, OTP)
- User profiles with avatar upload
- Follow/unfollow system (public/private accounts)
- Posts with reactions and comments
- DM chat with real-time Socket.IO
- WebRTC call signaling (voice/video/screen)
- Supabase integration (profiles, chat_members, messages)
- Frontend dashboard with all UI panels
- GIF picker (GIPHY API)
- Multi-theme (dark/light)
- Login/signup pages

### Phase 2: Real Connections 🔄 (In Progress)
- Connect frontend contacts list to real Supabase/backend users
- Real-time message delivery in ChatWindow via Socket.IO
- Profile page with editable bio, avatar, username
- Settings page (account settings, privacy, notifications)
- Follow requests (accept/decline)
- Search users by username
- Notification system (follow, message, reaction events)
- Favorites/saved posts page

### Phase 3: Communities & Groups 📋 (Planned)
- Group chats (many members, admin roles)
- Communities (public rooms with channels)
- Community discovery and join flow
- Channel messaging (text, media)
- Moderation tools (mute, kick, ban)
- Community analytics

### Phase 4: Media & Expression 📋 (Planned)
- Voice message recording and playback
- Photo/video upload in chats and posts
- Story creation and viewing
- Reaction picker (emoji reactions on messages)
- Message reply/thread
- Message editing and deletion (UI)
- Rich text formatting

### Phase 5: AI Features 📋 (Planned)
- DeepSeek AI chat assistant
- AI caption generator for posts
- AI content tone rewriter
- Smart reply suggestions
- AI moderation
- Bot framework (custom bots per community)

### Phase 6: Calls & Sharing 📋 (Planned)
- Voice call implementation (WebRTC + ICE)
- Video call with camera/mic controls
- Screen sharing (getDisplayMedia)
- Call recording
- Group calls

### Phase 7: Notifications & Personalization 📋 (Planned)
- Web Push notifications (service worker)
- In-app notification feed
- Personalized home feed algorithm
- User preferences and content filters
- Cross-device session sync

### Phase 8: Onboarding & SEO 📋 (Planned)
- Welcome wizard (pick interests, follow suggestions)
- SEO meta tags + Open Graph
- Server-side rendering or static generation for public pages
- Progressive Web App (PWA) manifest + service worker
- Accessibility audit and fixes

---

## 4. Data Models

### Sequelize (SQLite/PostgreSQL — backend)
```
User: id, firstName, lastName, username, password, otp, otpCreatedAt, isOtpExpired,
      isVerified, isAccountPrivate, bio, avatar, deletedAt
Follow: id, from, to, approved, createdAt
Post: id, userId, content, media, mediaType, createdAt
PostReaction: id, postId, userId, type
Comment: id, postId, userId, text, createdAt
CommentReaction: id, commentId, userId, type
Chat: id, createdAt
Member: id, chatId, userId, lastReadAt
Message: id, chatId, userId, text, deletedAt, createdAt
```

### Supabase (PostgreSQL — Supabase project)
```
profiles: id (uuid), username, display_name, avatar_url, bio, created_at, updated_at
chats: id (uuid), created_by, created_at
chat_members: chat_id, user_id, joined_at
messages: id, chat_id, sender_id, content, reply_to_id, attachment_url, attachment_type,
          created_at, updated_at, deleted_at
```

---

## 5. API Endpoints

### Auth (`/auth`)
- `POST /auth/signup` — register with email verification OTP
- `POST /auth/signin` — login, return JWT
- `POST /auth/verify` — verify OTP
- `POST /auth/forgot-password` — send reset email
- `POST /auth/reset-password` — reset with token

### Account (`/account`)
- `GET /account/me` — current user profile
- `PATCH /account/email` — change email
- `PATCH /account/password` — change password
- `PATCH /account/bio` — update bio
- `DELETE /account` — delete account

### Follow (`/follow`)
- `POST /follow/:userId` — follow/request follow
- `DELETE /follow/:userId` — unfollow
- `PATCH /follow/:requestId/accept` — accept follow request
- `PATCH /follow/:requestId/decline` — decline

### Post (`/post`)
- `GET /post` — feed
- `POST /post` — create post
- `DELETE /post/:id` — delete post
- `POST /post/:id/like` — toggle reaction

### Comment (`/comment`)
- `POST /comment/:postId` — add comment
- `DELETE /comment/:id` — delete comment
- `POST /comment/:id/react` — react to comment

### Chat (`/chat`)
- `GET /chat` — list all DMs
- `GET /chat/:partnerId` — load or create DM
- `GET /chat/:chatId/messages` — paginated messages
- `POST /chat/:chatId/messages` — send message (REST)
- `PATCH /chat/:chatId/read` — mark as read
- `DELETE /chat/:chatId` — delete conversation for me
- `DELETE /chat/:chatId/messages/:messageId` — unsend

---

## 6. Socket.IO Events

### DM Events
| Event | Direction | Payload |
|-------|-----------|---------|
| `dm:join` | client→server | `{ chatId }` |
| `dm:leave` | client→server | `{ chatId }` |
| `dm:message:send` | client→server | `{ chatId, text }` |
| `dm:message:new` | server→client | `{ id, chatId, userId, text, createdAt }` |
| `dm:error` | server→client | `{ message }` |

### Call Events (WebRTC Signaling)
| Event | Direction | Payload |
|-------|-----------|---------|
| `call:join` | client→server | `{ room }` |
| `call:leave` | client→server | `{ room }` |
| `call:invite` | client→server | `{ room, to }` |
| `call:offer` | client→server | `{ room, sdp }` |
| `call:answer` | client→server | `{ room, sdp }` |
| `call:ice-candidate` | client→server | `{ room, candidate }` |
| `call:hangup` | client→server | `{ room }` |
| `call:peer-joined` | server→client | `{ room }` |

---

## 7. Security Requirements

- JWT secrets must be long random strings (256-bit minimum)
- Passwords hashed with bcrypt (cost factor ≥ 12)
- OTP tokens expire after 10 minutes
- Private accounts: only approved followers can DM
- RLS on all Supabase tables — no anonymous reads of private data
- CORS: allowlist-only origins; no wildcard in production
- File uploads: validate MIME type and size limit (10MB)
- Input sanitization on all user-provided content
- Rate limiting on auth endpoints (TODO: implement)
- HTTPS-only in production (enforce via reverse proxy)

---

## 8. Deployment Architecture (Target)

```
                  ┌─────────────────┐
                  │   Cloudflare    │  CDN + DDoS protection
                  └────────┬────────┘
            ┌──────────────┴──────────────┐
            ▼                             ▼
    ┌───────────────┐            ┌────────────────┐
    │  Frontend SPA │            │  Backend API   │
    │  (Vercel/CF)  │            │  (Railway/Fly) │
    └───────────────┘            └───────┬────────┘
                                         │
                              ┌──────────┴──────────┐
                              ▼                      ▼
                      ┌──────────────┐    ┌──────────────────┐
                      │  PostgreSQL  │    │    Supabase       │
                      │  (prod DB)   │    │  (auth+profiles) │
                      └──────────────┘    └──────────────────┘
```

---

## 9. Engineering Principles

1. **Build incrementally** — each feature must be testable in isolation
2. **TypeScript everywhere** in the frontend — no `any` types
3. **Fail safely** — graceful degradation when Supabase/AI is not configured
4. **Mobile-first** — all UI responsive from 320px up
5. **Accessible** — ARIA labels, keyboard navigation, focus management
6. **Performance** — lazy load pages, optimize images, avoid unnecessary re-renders
7. **Observable** — meaningful console logs on backend, error boundaries on frontend
8. **Documented** — every new module gets OpenAPI docs (backend) or JSDoc (frontend)

---

## 10. Permanent Security, Operations, and Reliability Workstream

Mixer must be operated as a security-conscious production platform, not only as a social application.

### Security operations
- Maintain authentication, authorization, API abuse, rate-limit, upload, RLS, secret, and AI-use security events.
- Use structured, redacted logs and incident timelines.
- Classify and prioritize findings; track remediation and verification.
- Never log passwords, bearer tokens, API keys, or sensitive conversation content.

### AI-powered security analysis
- AI may explain alerts, summarize incidents, correlate events, and recommend remediation.
- AI must not execute destructive remediation or change production infrastructure.
- High-impact actions require explicit human approval.

### Authorized testing
- Test only local, staging, or explicitly authorized Mixer assets.
- Use OWASP ASVS, OWASP Top 10, API authorization tests, RLS pgTAP tests, secret scanning, SAST, dependency checks, container checks, and approved staging DAST.
- Do not run destructive tests, persistence tests, credential theft, stealth, evasion, or unauthorized third-party scanning.

### Firewall, WAF, and network
- Evaluate Cloudflare WAF, DDoS protection, bot/rate controls, segmentation, restricted database exposure, proxy trust, and container network boundaries.
- Document each rule and purpose.
- Do not create broad public access as a workaround.

### DevSecOps
- CI must verify frontend tests/build/typecheck/lint, backend tests/syntax, migrations, RLS tests, dependency results, secret scans, and supply-chain boundaries.
- Production jobs require protected environments, approval gates, pinned actions, least-privilege permissions, reproducible builds, artifact verification, and rollback documentation.

### Observability
- Define structured application logs, OpenTelemetry traces/metrics, and optional Prometheus/Grafana or Sentry integration.
- Monitor latency, errors, uptime, database failures, AI latency/cost/tokens, uploads, SSE/WebSockets, calls, and infrastructure resources.
- Minimize personal-data collection and document alert thresholds.

### Infrastructure and SRE
- Inspect Docker, health checks, shutdown behavior, restart policy, resources, backups, restoration, database connections, scaling, and rollback before changing infrastructure.
- Do not introduce paid infrastructure without approval.
- AWS, Cloudflare, Vercel, R2, and LiveKit changes remain source/configuration tasks until deployment access is approved.

### AI/ML threat detection
- Experimental spam, bot, anomaly, and abuse models require labeled evaluation, precision/recall/F1, false-positive review, explainability, latency, and cost measurement.
- Never automatically ban or severely restrict users based only on an experimental model.

### Operations automation
- Automation may collect events, triage, run tests, generate reports, propose dependency updates, and recommend rollback.
- Production mutations remain permission-gated and require human authorization.

### Required records
- Maintain `docs/SECURITY.md`, `docs/SECURITY_OPERATIONS.md`, `docs/PENETRATION_TESTING.md`, `docs/DEVSECOPS.md`, `docs/MONITORING.md`, `docs/OBSERVABILITY.md`, `docs/INFRASTRUCTURE.md`, `docs/INCIDENT_RESPONSE.md`, `docs/DISASTER_RECOVERY.md`, and `docs/AI_TASKBOARD.md`.
- Reports must distinguish source implementation, local test evidence, staging evidence, live deployment evidence, and monitoring activation.

