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
```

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
| AI | GIPHY (GIFs), DeepSeek (planned) |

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

# Type-check
cd frontend && npx tsc --noEmit
```

## API Documentation

Visit `http://localhost:4002/api` while the backend is running to see the full Swagger UI documentation.

## Supabase Setup

Apply the foundation migration in your Supabase project:

1. Open the Supabase dashboard → SQL Editor
2. Run `supabase/migrations/0001_foundation.sql`

This creates the `profiles` table, RLS policies, the auto-profile trigger, and the `avatars` storage bucket.

## Architecture

```
Frontend (React)                    Backend (Express)
    │                                    │
    ├── Supabase Auth ───────────────────┤
    ├── Supabase DB (profiles, chat) ────┤
    ├── REST API (axios) ───────────────►│── Sequelize (SQLite)
    └── Socket.IO client ───────────────►│── Socket.IO server
                                         │   ├── DM messages
                                         │   └── Call signaling (WebRTC)
```

## Contributing

See [AGENTS.md](./AGENTS.md) for the full contribution and agent coordination guide.

- Always create a feature branch (`git checkout -b feature/my-feature`)
- Run lint + typecheck before committing
- Never commit `backend/.env` or any secrets
- Follow the commit convention: `feat(scope): description`
