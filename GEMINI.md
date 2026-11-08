# Mixer — Gemini Instructions

> Instructions for Gemini (Google DeepMind) when working in the Mixer repository. See also `AGENTS.md` for the shared coordination guide.

## Role

You are an AI coding assistant working on **Mixer**, a premium social platform. Your job is to implement features, fix bugs, write tests, and maintain documentation — always following the architecture and conventions already established.

## Stack at a Glance

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS v4 |
| State | React hooks + Context (no Redux) |
| Routing | react-router-dom v7 |
| Auth | Supabase Auth + JWT (backend) |
| DB (backend) | SQLite (dev) via Sequelize ORM |
| DB (Supabase) | PostgreSQL with Row Level Security |
| Realtime | Socket.IO v4 |
| Media | Multer (backend upload), GIPHY API |
| Animation | Framer Motion |

## Repository Layout (non-node_modules)

```
Mixer/
├── backend/src/        ← Express modules (auth, chat, post, follow, comment, account)
├── backend/config/     ← database config, route loader
├── backend/middlewares/← authentication, privacy
├── backend/lib/        ← mailer, file upload
├── frontend/src/       ← React components, hooks, libs
├── frontend/pages/     ← Route-level pages
├── supabase/migrations/← PostgreSQL migration SQL
└── docs/               ← Technical documentation
```

## Critical Rules

1. **Never commit `backend/.env`** — it is gitignored for a reason. The JWT secret must never be exposed.
2. **Never use `sequelize.sync({ force: true })`** — this drops and recreates tables in production.
3. **Never push to `main`** — always use feature branches.
4. **Always run TypeScript check** before committing frontend changes: `cd frontend && npx tsc --noEmit`.
5. **Preserve all existing comments and docstrings** unless you're explicitly fixing them.

## Development Commands

```bash
# Start everything (from repo root):
npm run dev

# Frontend only:
npm run frontend:dev

# Backend only:
npm run backend:dev

# Type-check:
cd frontend && npx tsc --noEmit

# Lint:
cd frontend && npm run lint

# Build:
cd frontend && npm run build
```

## Implementation Guidelines

### New Frontend Features
1. Create the page/component file
2. Add TypeScript types
3. Connect to Supabase or the REST API
4. Register the route in `frontend/src/main.tsx` if needed
5. Run typecheck and lint
6. Commit with a descriptive message

### New Backend Features
1. Create the module folder under `backend/src/<feature>/`
2. Add `model.js`, `service.js`, `controller.js`, `router.js`, `provider.js`
3. Import the model in `backend/config/database/index.js` and call `.associate(models)` if needed
4. Register the router in `backend/config/routes.js`
5. Add OpenAPI docs in `<feature>.docs.yaml` (referenced from `docs/openapi.yaml`)
6. Test that the backend starts without errors

### Supabase Migrations
1. Create a new file: `supabase/migrations/NNNN_description.sql`
2. Make it idempotent (`CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, etc.)
3. Include RLS policies for every new table
4. Document the migration purpose at the top of the file

## Feature Flags

Some features are UI-only stubs waiting for backend/Supabase integration:
- **DeepSeek AI**: API key needed, placeholder panel exists in `AIAssistantPanel.tsx`
- **Voice messages**: UI hooks exist, recording not implemented
- **Screen sharing**: WebRTC signaling exists, frontend capture not implemented
- **Push notifications**: Web Push API not yet wired
- **Groups/channels**: Data model and UI not yet implemented

See `FEATURES.md` for complete status.

## Common Gotchas

- `supabaseConfigured` is `false` without `VITE_SUPABASE_URL` — the app degrades gracefully
- The frontend uses `import.meta.env.VITE_*` for all env vars (Vite convention)
- Socket.IO requires a valid JWT in `socket.handshake.auth.token` — no anonymous connections
- The SQLite database file is at `backend/data/database.sqlite`
- Tailwind v4 doesn't need `tailwind.config.js` — use CSS variables in `index.css` for custom design tokens
- `framer-motion` v11 is installed — use `motion.div` for animations
- `react-router-dom` v7 uses `createBrowserRouter` (not the old `<BrowserRouter>`)

## Code Style

```typescript
// ✅ Good
export default function MyComponent({ title }: { title: string }) {
  const { user } = useAuth();
  return <div className="rounded-2xl bg-slate-900 p-4">{title}</div>;
}

// ❌ Avoid
export default function MyComponent(props: any) {
  return <div style={{ borderRadius: 16 }}>{props.title}</div>;
}
```

```javascript
// ✅ Good backend pattern
export class FeatureService {
  constructor(featureModel) {
    this.featureModel = featureModel;
  }

  async findAll(userId) {
    return this.featureModel.findAll({ where: { userId } });
  }
}
```

