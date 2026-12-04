---
applyTo: "**"
---

# GitHub Copilot Instructions for Mixer

## Project Overview

Mixer is a full-stack social platform. Stack: React 19 + TypeScript + Vite + Tailwind CSS v4 (frontend), Node.js + Express 5 + Sequelize + SQLite (backend), Supabase for auth/profiles/storage, Socket.IO for real-time features.

## Critical Rules

- **Never commit `backend/.env`** — always gitignored
- **Never push to `main`** — use feature branches
- **Always run `cd frontend && npx tsc --noEmit`** before committing
- **Never use `{ force: true }` in `sequelize.sync()`**
- **Keep secrets out of frontend code** — use `import.meta.env.VITE_*` only

## Code Conventions

### Frontend (TypeScript + React)
- Strict TypeScript — no `any` types
- React hooks + Context for state — no Redux
- Tailwind CSS classes for styling — no inline styles, no CSS-in-JS
- Named exports for components, default exports for pages
- Use `useAuth()` from `src/lib/auth-context` for session
- Pages go in `frontend/pages/`, components in `frontend/src/components/`

### Backend (Node.js ESM)
- `"type": "module"` — use `import`/`export`, not `require`
- Service-controller-router-provider pattern per module
- Register models in `backend/config/database/index.js`
- Register routers in `backend/config/routes.js`
- Always validate `socket.data.userId` in Socket.IO handlers
- Check membership before any chat DB write

## Project Structure Quick Reference

```
frontend/src/components/   ← Shared UI components
frontend/src/lib/          ← Supabase client, auth context, helpers
frontend/src/types/        ← TypeScript types
frontend/pages/            ← Route-level page components
backend/src/<module>/      ← Feature modules (auth, chat, post, etc.)
backend/config/            ← DB config, route loader
supabase/migrations/       ← SQL migrations (must be idempotent)
```

## Common Patterns

```typescript
// Auth access in React components
const { user, session, loading } = useAuth();

// Supabase query
const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).single();

// Tailwind component style
<div className="rounded-[28px] border border-white/10 bg-slate-900/80 p-6 shadow-xl">
```

```javascript
// Socket.IO handler pattern
socket.on('dm:message:send', async (data) => {
  const chatId = data?.chatId ? Number(data.chatId) : 0;
  const userId = Number(socket.data.userId);
  if (!chatId || !userId) return;
  const member = await models.Member.findOne({ where: { chatId, userId } });
  if (!member) return;
  // proceed safely
});
```

## Tailwind Design Tokens

- Background: `bg-slate-950`, `bg-slate-900`, `bg-slate-800`
- Accent: `from-indigo-500 to-pink-500` (gradient)
- Label text: `text-pink-400 uppercase tracking-[0.3em] text-sm`
- Borders: `border-white/10`, `border-slate-700`
- Border radius: `rounded-[28px]` for panels, `rounded-2xl` for cards, `rounded-full` for pills

## Available Env Variables

Frontend: `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_GIPHY_API_KEY`, `VITE_MIXER_LOGO_URL`

Backend: `PORT`, `JWT_SECRET`, `CLIENT_ORIGIN`, `DB_NAME`, `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`

## Permanent Security and Operations Workstream

- Add security operations, DevSecOps, authorized testing, observability, monitoring, incident response, disaster recovery, and infrastructure/SRE work to project plans.
- Inspect real configuration first; do not infer infrastructure or monitoring from source files.
- Never log secrets or sensitive conversation content.
- AI security analysis is advisory only; destructive remediation and production mutations require human approval.
- Keep penetration testing limited to local, staging, or explicitly authorized assets.
- Do not introduce paid cloud resources or claim live monitoring/deployment without verification.

