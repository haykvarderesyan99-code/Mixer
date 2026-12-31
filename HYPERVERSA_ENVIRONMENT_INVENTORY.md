# Hyperversa — Environment & Integration Inventory

**Updated:** 2026-12-29
**Rule:** Only variable NAMES and configured/missing status are recorded. No secret values are printed, stored, or requested.

## Backend (`backend/.env`)

| Variable | Purpose | Status |
|---|---|---|
| `PORT` | API listen port | Configured |
| `CLIENT_ORIGIN` | CORS origin | Configured |
| `DB_NAME` | SQLite filename | Configured |
| `SUPABASE_URL` | Supabase project URL | Name present in `backend/.env` (value not read); validity UNVERIFIED |
| `SUPABASE_PUBLISHABLE_KEY` | Supabase anon/publishable key (server REST) | Name present in `backend/.env` (value not read); validity UNVERIFIED |
| `SUPABASE_JWT_SECRET` | HS256 verification (only if project uses HS256) | Name present in `backend/.env` (value not read); validity UNVERIFIED |
| `SUPABASE_SERVICE_ROLE_KEY` (name not yet defined) | Required server-only key for trusted `create_group_chat_trusted` (Model A) | **MISSING** — no name in `backend/.env`; must never appear in frontend code; needs owner approval before provisioning |
| `JWT_SECRET` | Legacy — no longer required by app | Configured (legacy) |
| `DEEPSEEK_API_KEY` | AI provider | Configured |
| `OPENROUTER_API_KEY` | AI provider | Configured |
| `OPEN_AI_API_KEY` | AI provider | Configured |
| `ANTHROPIC_API_KEY` | AI provider | Configured |
| `ANTHROPIC_WORKSPACE_ID` | AI provider metadata | Configured |
| `GEMINI_API_KEY` | AI provider | Configured |
| `GROQ_API_KEY` | AI provider | Configured |
| `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` / `LIVEKIT_URL` | Calls | Configured |
| `TURN_URLS` / `TURN_AUTH_SECRET` / `TURN_TTL_SECONDS` | TURN relay | Configured |
| `SENTRY_DSN` | Error monitoring | Configured |
| `GMAIL_HOST` / `GMAIL_USER` / `GMAIL_PASS` | Legacy SMTP | Configured |

## Frontend (`frontend/.env.local`)

| Variable | Purpose | Status |
|---|---|---|
| `VITE_API_URL` | Backend base URL | Configured |
| `VITE_SUPABASE_URL` | Supabase project URL | Configured |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase anon key (public) | Configured |
| `VITE_GIPHY_API_KEY` | GIF picker | Configured |
| `VITE_MIXER_LOGO_URL` | Branding | Configured |

## Notes

- "Configured" means a non-empty assignment exists; it does **not** prove the credential is valid or live-tested.
- Provider keys are server-side only; no private key is exposed through `VITE_*`.
- No paid infrastructure was enabled and no billing settings were changed.
- Live provider calls, Supabase remote RLS, and deployment remain **NOT TESTED / UNVERIFIED**.
