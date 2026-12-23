# Mixer

**A premium social platform** — real-time messaging, communities, AI features, and multimedia in one polished hub.

## Quick Start

```bash
# From the repo root — starts both services:
npm install
npm run dev
```

Frontend opens at `http://localhost:5173`, backend API at `http://localhost:4002`, API docs at `http://localhost:4002/api`.

## Setup

### Backend
```bash
cd backend
cp .env.example .env   # then edit with your values
npm install
npm run dev
```

### Frontend
```bash
cd frontend
cp .env.example .env.local   # then add your keys
npm install
npm run dev
```

### Required Environment Variables

**`frontend/.env.local`**
```
VITE_API_URL=http://localhost:4002
VITE_SUPABASE_URL=https://ykpaodclkfxfhwxlihok.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<your-supabase-anon-key>
VITE_GIPHY_API_KEY=<your-giphy-key>   # optional — GIF picker
```

**`backend/.env`**
```
PORT=4002
JWT_SECRET=<long-random-secret>
CLIENT_ORIGIN=http://localhost:5173
DB_NAME=database.sqlite
SUPABASE_URL=<server-side-project-url>
SUPABASE_JWT_SECRET=<only-if-Supabase-uses-HS256>
DEEPSEEK_API_KEY=<optional-server-side-provider-key>
```

`SUPABASE_JWT_SECRET` and `DEEPSEEK_API_KEY` are server-only. Never prefix them
with `VITE_` or put them in the frontend environment. The AI endpoints require a
valid Supabase access token and a configured `SUPABASE_URL`; an absent provider
key returns an unavailable response instead of a simulated answer.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS v4 |
| Routing | react-router-dom v7 |
| Auth | Supabase Auth |
| Realtime | Socket.IO v4 |
| Backend | Node.js, Express 5, Sequelize, SQLite |
| Cloud DB | Supabase (PostgreSQL) |
| Animation | Framer Motion |
| AI | DeepSeek-backed server endpoint (configuration and live integration unverified) |

## Documentation Index

| Document | Purpose |
|----------|---------|
| [AGENTS.md](./AGENTS.md) | AI agent coordination guide |
| [CLAUDE.md](./CLAUDE.md) | Claude-specific instructions |
| [GEMINI.md](./GEMINI.md) | Gemini-specific instructions |
| [.github/copilot-instructions.md](./.github/copilot-instructions.md) | GitHub Copilot instructions |
| [FEATURES.md](./FEATURES.md) | Feature status tracker |
| [MIXER_MASTER_PROMPT.md](./MIXER_MASTER_PROMPT.md) | Product vision and roadmap |
| [DUAL_AGENT_RUNBOOK.md](./DUAL_AGENT_RUNBOOK.md) | Multi-agent coordination |
| [docs/TECHNICAL_AUDIT.md](./docs/TECHNICAL_AUDIT.md) | Codebase audit and recommendations |
| [backend/docs/openapi.yaml](./backend/docs/openapi.yaml) | REST API documentation |

## Development Commands

```bash
npm run dev            # Start frontend + backend together
npm run frontend:dev   # Frontend only
npm run backend:dev    # Backend only
npm run lint           # Lint frontend
npm run build          # Build frontend
npm test               # Backend tests + frontend build + lint

# Type-check
cd frontend && npx tsc --noEmit

# Backend unit tests and syntax checks only
npm --prefix backend test
```

## API Documentation

Visit `http://localhost:4002/api` while the backend is running to see the full Swagger UI documentation.

## Supabase Setup

Migrations are ordered SQL files. The latest authorization migration has not
been validated against PostgreSQL in this repository environment. Do not apply
it to production before running the migration and its pgTAP tests in a
disposable development project.

1. Open a disposable Supabase/PostgreSQL project.
2. Review and apply `supabase/migrations/0001_foundation.sql`.
3. Review and apply `supabase/migrations/0002_messages_realtime.sql`.
4. Review and apply `supabase/migrations/0003_chat_authorization.sql`.
5. Review and apply `supabase/migrations/0004_ai_conversations.sql`.
6. Review and apply `supabase/migrations/0005_profile_privacy.sql`.
7. Run the four pgTAP suites in `supabase/tests/` in a disposable PostgreSQL/Supabase
   environment before any production migration:
   - `0003_chat_authorization.test.sql`
   - `0004_ai_conversations.test.sql`
   - `0005_profile_privacy.test.sql`
   - `0006_storage_access.test.sql`

These local suites are verification evidence for the disposable environment only.
Deployed migration state and live RLS remain UNVERIFIED until the target database
is inspected directly.

Migration 0001 creates the `profiles` table, RLS policies, the auto-profile
trigger, and the `avatars` storage bucket. Migration 0002 adds chat/message
tables. Migration 0003 narrows chat and media authorization and adds a
direct-chat RPC; it is a candidate for dev validation, not a production-ready
or live-verified change.

## Architecture

```
Frontend (React)                    Backend (Express)
    │                                    │
    ├── Supabase Auth                     │
    ├── Supabase DB (profiles, chat)      │
    ├── REST API (axios) ───────────────►│── Sequelize (SQLite)
    ├── Supabase Realtime (target for chat; not wired to active dashboard)
    └── Socket.IO (legacy numeric-ID JWT/SQLite transport; transitional only)
```

Supabase is the target canonical identity and chat database. The legacy Express
API and SQLite models remain in the repository; migration and retirement are
not complete. See [the implementation roadmap](./docs/IMPLEMENTATION_ROADMAP.md).

## Contributing

See [AGENTS.md](./AGENTS.md) for the full contribution and agent coordination guide.

- Always create a feature branch (`git checkout -b feature/my-feature`)
- Run lint + typecheck before committing
- Never commit `backend/.env` or any secrets
- Follow the commit convention: `feat(scope): description`
