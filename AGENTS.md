# Mixer — AI Agent Coordination Guide

> This file tells AI agents (Claude, Gemini, Copilot, Cursor, etc.) how to operate safely inside this repository.

## Repository Overview

**Mixer** is a full-stack social platform with:
- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4 + Supabase + Socket.IO client
- **Backend**: Node.js + Express 5 + Sequelize + SQLite + Socket.IO server + JWT auth
- **Database (Supabase)**: PostgreSQL with RLS policies, auth triggers, and storage buckets
- **Realtime**: Socket.IO for DMs, calls, typing indicators
- **AI**: DeepSeek integration (planned), GIPHY for GIFs

## Branch Strategy

| Branch | Purpose |
|--------|---------|
| `main` | Protected production branch — never push directly |
| `feature/mixer-implementation` | Active development branch |
| `feature/*` | Individual feature branches |

**Always create a local branch before making changes.** Never commit directly to `main`.

## Project Structure

```
Mixer/
├── backend/                  # Express + Sequelize API
│   ├── src/
│   │   ├── auth/             # JWT auth, bcrypt, OTP
│   │   ├── account/          # Account management
│   │   ├── chat/             # DMs, messages, members
│   │   ├── comment/          # Post comments + reactions
│   │   ├── follow/           # Follow/follower graph
│   │   └── post/             # Posts + reactions
│   ├── config/
│   │   ├── database/         # Sequelize config + model index
│   │   └── routes.js         # Route loader
│   ├── middlewares/          # Authentication, privacy guards
│   ├── lib/                  # Shared utilities (mailer, upload)
│   ├── docs/openapi.yaml     # Swagger/OpenAPI spec
│   └── index.js              # App entrypoint + Socket.IO
├── frontend/                 # React SPA
│   ├── src/
│   │   ├── components/       # UI components
│   │   ├── lib/              # Auth context, Supabase, chat helpers
│   │   ├── types/            # TypeScript types incl. database.ts
│   │   ├── helpers/          # Validators, utilities
│   │   ├── App.tsx           # Main dashboard page
│   │   ├── layout.tsx        # Navigation shell
│   │   └── main.tsx          # Router + providers
│   └── pages/                # Route-level page components
├── supabase/
│   └── migrations/           # SQL migrations (run in Supabase SQL editor)
├── docs/                     # Technical documentation
├── AGENTS.md                 # This file
├── FEATURES.md               # Feature status tracker
├── GEMINI.md                 # Gemini-specific agent instructions
├── CLAUDE.md                 # Claude-specific agent instructions
├── MIXER_MASTER_PROMPT.md    # Product vision and engineering requirements
└── DUAL_AGENT_RUNBOOK.md     # Multi-agent coordination runbook
```

## Safe Operations

### ✅ Always Safe
- Reading any source file
- Running `npm run lint` / `npm run build` / type-checks
- Creating new feature files in the right folders
- Writing tests
- Updating documentation

### ⚠️ Requires Care
- Modifying `config/database/index.js` — affects all model associations
- Modifying Sequelize models — may require DB migration
- Changing CORS origins or JWT middleware
- Modifying Supabase migrations (must be idempotent)

### 🚫 Never Do
- Commit or expose `backend/.env` or any real secrets
- Push directly to `main` or deploy to production
- Use `{ force: true }` on `sequelize.sync()` in any environment
- Run `git filter-repo` without explicit user approval
- Modify `.gitignore` to include secrets

## Environment Variables

### Backend (`backend/.env`)
```
PORT=4002
JWT_SECRET=<long-random-secret>
CLIENT_ORIGIN=http://localhost:5173
DB_NAME=database.sqlite
SUPABASE_URL=<server-side-project-url>
SUPABASE_JWT_SECRET=<only-if-Supabase-uses-HS256>
DEEPSEEK_API_KEY=<optional-provider-key>
GMAIL_HOST=         # optional legacy SMTP
GMAIL_USER=         # optional legacy SMTP
GMAIL_PASS=         # optional legacy SMTP
```

### Frontend (`frontend/.env.local`)
```
VITE_API_URL=http://localhost:4002
VITE_GIPHY_API_KEY=<giphy-key>
VITE_MIXER_LOGO_URL=
VITE_SUPABASE_URL=https://ykpaodclkfxfhwxlihok.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<anon-key>
```

## Development Workflow

```bash
# From repo root — starts both services:
npm install
npm run dev

# Frontend only:
cd frontend && npm run dev

# Backend only:
cd backend && npm run dev

# Type-check frontend:
cd frontend && npx tsc --noEmit

# Lint frontend:
cd frontend && npm run lint

# Backend unit and syntax tests:
npm --prefix backend test
```

## Coding Standards

- **Frontend**: TypeScript strict, no `any`, prefer `const`, named exports for pages
- **Backend**: ESM modules (`"type": "module"`), async/await, service-controller-router pattern
- **Database**: Sequelize models with explicit associations; never raw SQL except migrations
- **Socket.IO**: Always validate `socket.data.userId` before DB writes
- **Security**: Sanitize all user input; check membership before chat operations
- **API**: Follow existing service-controller-provider-router pattern per module

## Testing

```bash
# Backend unit tests and syntax checks:
npm --prefix backend test

# Run frontend build check:
cd frontend && npm run build

# Run lint:
cd frontend && npm run lint

# PostgreSQL/RLS tests are in supabase/tests and require a configured disposable
# Supabase/PostgreSQL test environment; do not treat source-only tests as RLS proof.
```

## Git Commit Convention

```
<type>(<scope>): <short description>

feat(chat): add real-time message delivery via Socket.IO
fix(auth): handle expired JWT gracefully
docs(agents): update AGENTS.md with new module structure
chore(deps): upgrade framer-motion to v11
```

Types: `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `style`

## Module Interaction Map

```
Auth (Supabase) → AuthContext → Layout (guard) → Pages
Backend JWT    → middleware/authentication → all API routes
Socket.IO      → JWT middleware → chat/call events
Sequelize      → SQLite (dev) / PostgreSQL (prod)
Supabase       → profiles, chats, messages, storage
```

## Key Design Decisions

1. **Dual backend**: SQLite/Sequelize for auth/posts/follow; Supabase for profiles/chat/messages
2. **Frontend uses both**: axios for REST API calls, Supabase client for auth and DB queries
3. **Socket.IO is on backend**: used for real-time DM delivery and WebRTC call signaling
4. **Supabase auth is primary**: login/signup goes through Supabase, JWT from backend is secondary
5. **Tailwind v4**: uses `@tailwindcss/vite` plugin — no `tailwind.config.js` needed

## Permanent Security and Operations Workstream

- Add security operations, DevSecOps, authorized testing, observability, monitoring, incident response, disaster recovery, and infrastructure/SRE work to project plans.
- Inspect real configuration before changing infrastructure.
- Never log passwords, bearer tokens, API keys, or sensitive conversation content.
- AI may analyze and recommend; it may not execute destructive production remediation.
- High-impact infrastructure, credential, migration, and deployment actions require human approval.
- Penetration testing is restricted to local, staging, or explicitly authorized assets.
- CI must remain source-verifiable and must not require paid infrastructure or expose secrets.
- Preserve separation among AI investigation, approval, and remediation.
- Maintain `docs/SECURITY_OPERATIONS.md`, `docs/PENETRATION_TESTING.md`, `docs/DEVSECOPS.md`, `docs/MONITORING.md`, `docs/OBSERVABILITY.md`, `docs/INFRASTRUCTURE.md`, `docs/INCIDENT_RESPONSE.md`, and `docs/DISASTER_RECOVERY.md`.

