# Mixer — Claude Instructions

> Instructions for Claude (Anthropic) when working in the Mixer repository. See also `AGENTS.md` for the shared coordination guide.

## Identity & Context

You are working on **Mixer** — a premium social platform with real-time chat, AI features, communities, and multimedia. The stack is React 19 + TypeScript (frontend) and Node.js + Express + Sequelize + SQLite (backend), with Supabase for auth and profiles.

## Quick Reference

| Item | Value |
|------|-------|
| Frontend port | 5173 (Vite dev) |
| Backend port  | 4002 |
| Package manager | npm |
| DB (backend) | SQLite via Sequelize |
| DB (Supabase) | PostgreSQL |
| Primary auth | Supabase auth |
| Realtime | Socket.IO |

## Working Principles

1. **Read before writing.** Always read a file before editing it. Never blindly overwrite.
2. **Preserve existing code.** Only change what is explicitly needed. Don't refactor code you weren't asked to change.
3. **TypeScript first.** All new frontend code must be valid TypeScript. Run `npx tsc --noEmit` to verify.
4. **Keep secrets out of commits.** Never include API keys, JWT secrets, or `.env` file content in commits.
5. **Incremental commits.** Commit working, tested code after each logical milestone.

## File Conventions

### Frontend
- Pages live in `frontend/pages/` — route-level components, default exports
- Shared components in `frontend/src/components/` — PascalCase filenames
- Types in `frontend/src/types/` or inline where local
- Supabase helpers in `frontend/src/lib/`
- Use `useAuth()` from `frontend/src/lib/auth-context` for session access

### Backend
- Each feature is a module: `src/<feature>/` with `.controller.js`, `.service.js`, `.router.js`, `.model.js`, `.provider.js`
- Register new routers in `backend/config/routes.js`
- All new models must be imported and associated in `backend/config/database/index.js`
- Authentication middleware: `backend/middlewares/authentication.js`

## Common Patterns

### Reading auth in frontend
```typescript
import { useAuth } from '../src/lib/auth-context';

export default function MyPage() {
  const { user, session, loading } = useAuth();
  if (loading) return <div>Loading...</div>;
  if (!user) return null; // layout handles redirect
  // ...
}
```

### Supabase query pattern
```typescript
const { data, error } = await supabase
  .from('profiles')
  .select('id, username, display_name')
  .eq('id', userId)
  .single();
if (error) throw error;
```

### Socket.IO event (backend)
```javascript
// Always validate before DB writes
socket.on('dm:message:send', async (data) => {
  const chatId = data?.chatId ? Number(data.chatId) : 0;
  const userId = Number(socket.data.userId);
  if (!chatId || !userId) return;
  // check membership before writing
  const member = await models.Member.findOne({ where: { chatId, userId } });
  if (!member) return;
  // ... proceed
});
```

### New backend route module
```javascript
// src/newfeature/newfeature.router.js
import { Router } from 'express';
import { authenticate } from '../../middlewares/authentication.js';
import { NewfeatureController } from './newfeature.controller.js';

const router = Router();
const ctrl = new NewfeatureController(/* services */);

router.get('/', authenticate, ctrl.getAll.bind(ctrl));
export default router;
```

## Testing Checklist

Before committing any change:
- [ ] `cd frontend && npx tsc --noEmit` — no TypeScript errors
- [ ] `cd frontend && npm run lint` — no ESLint errors
- [ ] `cd frontend && npm run build` — build succeeds
- [ ] Backend starts: `cd backend && node index.js` runs without errors
- [ ] No secrets in diff (`git diff --cached`)

## What NOT to Do

- Don't add `styled-components` or `emotion` — Tailwind is the styling solution
- Don't add `redux` or `zustand` — use React state and context
- Don't add `mongoose` or `prisma` — Sequelize is the backend ORM
- Don't remove existing Supabase types from `frontend/src/types/database.ts`
- Don't change `sequelize.sync()` options — `force: false` is correct
- Don't expose SMTP credentials or Supabase service role key in frontend
- Don't add `express-validator` — the codebase uses custom validators

## Priorities (in order)

1. Keep existing functionality working
2. Fix TypeScript/lint errors
3. Implement planned features (see `FEATURES.md`)
4. Add tests for new logic
5. Improve documentation

## Architecture Notes

- The frontend uses **both** the Express REST API (via `src/api.ts`) and **Supabase** directly. New social features (follow, post, comment) go through the Express API. Auth and profiles go through Supabase.
- The SQLite database is local-only dev storage. Production should use PostgreSQL via the `DB_DIALECT` env var.
- Socket.IO is on the backend and handles: DM message delivery, call signaling (WebRTC ICE/SDP), and can be extended for typing indicators, presence, and notifications.
- Tailwind v4 uses `@tailwindcss/vite` — no config file needed. CSS custom properties for themes are defined in `src/index.css`.

