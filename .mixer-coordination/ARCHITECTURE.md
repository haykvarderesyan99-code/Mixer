# Mixer — Architecture (verified state)

> Reflects code as it exists in the working tree (commit `7108c85` plus staged
+ Phase 1–4 work). Claims verified against actual source/tests.

## Stack
- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS v4. Supabase client
  for auth/DB. Socket.IO client. React Router 7. Framer Motion 11.
- **Backend:** Node.js ESM + Express 5 + Sequelize + SQLite (transitional) +
  Socket.IO server. JWT auth via Supabase. Bcrypt. Multer uploads.
- **Database:** Supabase PostgreSQL (canonical identity, RLS) + transitional
  SQLite (`backend/data/database.sqlite`) for legacy social data.
- **Identity:** Canonical Supabase UUID (`auth.users.id`) mapped to legacy
  numeric SQLite `Users.id` via `Users.supabase_id` (unique index).

## Module layout (backend)
```
backend/
  index.js                     # app entry, routes, Socket.IO, static uploads, error handler
  config/
    routes.js                  # explicit route mounting per module
    database/index.js          # Sequelize model registry + associations
  middlewares/
    supabaseAuthentication.js  # verifySupabaseAccessToken + requireSupabaseUser
    identityAuthentication.js  # requireLinkedSupabaseUser (adds legacy Users row)
    rateLimiter.js, privacy.js
  lib/
    socketAuth.js              # Supabase-only socket verification
    socketHandlers.js          # dm:join/message/typing/read, call:* events
    socketRoomAuthorization.js # room membership via gateway.isMember
    supabaseChatAccess.js      # Supabase chat gateway (RLS-scoped)
    originPolicy.js            # CORS origin allowlist
  src/<module>/                # service/controller/provider/router/validators per module
  migrations/                  # additive idempotent SQLite migration runners
  test/                        # node:test suites (unit + isolated real-SQLite integration)
```

## Conventions
- Every authenticated route uses `requireSupabaseUser` (UUID) or
  `requireLinkedSupabaseUser` (resolves numeric `Users` row). Identity is
  ALWAYS server-derived from the verified token; never client-supplied.
- Provider pattern: `*.provider.js` builds service/controller and binds
  `init.middlewares` + `init.validators`; `*.router.js` mounts routes.
- Tests use isolated temp SQLite (never the production DB). Migrations run via
  standalone `run-*.js` scripts against a path argument.

## Verified gaps
- Network-dependent integration tests cannot run in sandbox (EPERM on localhost).
- Live AI keys and remote Supabase RLS unavailable.
- Backend `tar` high-severity advisory unresolved.
