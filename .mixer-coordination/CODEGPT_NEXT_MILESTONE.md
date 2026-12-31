# Hyperversa / Mixer — Next Milestone Handoff (CodeGPT → Kilo)

**Date:** 2026-12-26 (evening) · **Owner-approved decisions:** automatic AI fallback = approved; media storage = Supabase Storage.
**Persistence boundary:** AI conversations stay in SQLite/Sequelize until the owner separately approves the Supabase AI conversation migration. No production migrations without approval.

## 1. Visible app failures — diagnosis (see docs/SUPABASE_SCHEMA_DRIFT.md)

1. **Direct Messages "Failed to load conversations"** — deployed Supabase project is behind the
   repo migrations. Missing on the deployed project: `chat_members.last_read_at` (0002/0006),
   `chats.direct_participant_low/high` (0003), `create_direct_chat` RPC (0003/0005),
   `profiles.is_private` (0005), and the `avatars` / `media` storage buckets (0001/0002).
   - Code fix (done): `useChats` / `PersistentChatWorkspace` now surface the real PostgREST
     message and a schema-drift explanation instead of the generic text.
   - Repo fix (done): `supabase/migrations/0006_chat_members_last_read_at.sql` (0002 only had the
     column inside CREATE TABLE IF NOT EXISTS, so existing tables never got it).
   - **Owner action:** apply migrations in order `0001 → 0002 → 0003 → 0005 → 0006` in the
     Supabase project (owner approval required; not executed). Then re-verify with the REST probe.
2. **Home feed stuck on "Account linked. Loading your feed…"** — application bug in
   `PersistentFeed.tsx`: `loading` stayed true whenever a successful response returned 0 posts.
   - Code fix (done): `loadedForUser` flag; empty feed now leaves loading and renders the empty state.

## 2. Automatic fallback — implemented + tests

- `buildFallbackPolicy`: **enabled by default** (`AI_FALLBACK_ENABLED=false` disables),
  explicit order `DEFAULT_FALLBACK_ORDER = [groq, gemini, openai, deepseek, openrouter, anthropic]`,
  override via `AI_FALLBACK_PROVIDERS`, max total attempts `AI_FALLBACK_MAX_ATTEMPTS` (default 3, 1-6).
- The user-selected provider is always tried first. Candidates with no configured key are skipped.
- Non-retryable codes (never fallback, even if listed): `aborted`, `not_configured`,
  `provider_auth_error`, `provider_request_error` (HTTP 400/404/422), `billing_or_quota`,
  `rate_limited`, `context_too_large`, `invalid_response`.
- No fallback after any streamed chunk (`sentChunks`), bounded attempts, both `generate()` and
  `streamGenerate()` share `fallbackAttempts()` + `resolveRetryableCodes()`.
- `fallback` metadata returned on both paths (`originalProvider/Model`, `actualProvider/Model`,
  `originalStatus/Code`), streamed in the `done` event; panel shows a fallback notice.
- Cost documented in `docs/AI_API_CONTRACT.md` and `backend/.env.example`.

## 3. Live provider status (verified 2026-12-26, no keys printed)

| Provider | Key | Live result |
|---|---|---|
| Groq | present | **live-verified**: generate + stream + usage + cancellation OK |
| Google Gemini | present | **live-verified after auth fix**: chat path needs `Authorization: Bearer`; `/models` uses `x-goog-api-key`; model `gemini-3.5-flash-lite` |
| DeepSeek | present | auth + `/models` OK; generation → **402 insufficient balance** (owner action) |
| Anthropic | present | **400**: key needs workspace scope → set `ANTHROPIC_WORKSPACE_ID` (supported) or use workspace-scoped key |
| OpenRouter | present | **401 "User not found"** (invalid key; `/models` is public → health check now validates `/key`) |
| OpenAI | **missing** | add `OPENAI_API_KEY` |

## 4. Kilo next tasks — Supabase Storage (owner-approved) + remaining integration

1. **Media storage → Supabase Storage**
   - Current state: frontend `uploadMedia()` → Express `POST /media/upload` → local disk
     `backend/public/uploads` served publicly via `express.static` (no auth). Not permanent.
   - Buckets `avatars` and `media` do **not exist** on the deployed project; policies are in
     `0001_foundation.sql` (avatars) and `0002_messages_realtime.sql` (media, owner-folder
     `(storage.foldername(name))[1] = auth.uid()::text`). Apply migrations first (owner approval).
   - Implement: authenticated upload with the user's Supabase access token; owner-folder path
     `<uid>/<kind>/<uuid>.<ext>`; private buckets; typed MIME/size validation (reuse
     `lib/upload.js` allowlist + `file-type` check); signed download URLs (`createSignedUrl` /
     storage signed endpoint) for private objects; no service-role key in the frontend; no
     public buckets; replace the local-disk upload path; keep upload progress + real error
     messages in `PersistentFeed`/media UI. Do not activate R2.
   - Coordinate with CodeGPT before editing `frontend/src/api.ts`, `PersistentFeed.tsx`,
     `backend/src/media/*`.
2. **Frontend**: `AIAssistantPanel` (provider/model, streaming, cancel, history, fallback,
   usage) and AI Lab are integrated; keep ID types numeric while conversations stay in SQLite.
3. **Do not** add production migrations or apply SQL without owner approval; 0006 is a repo file
   only.
4. Re-run: `cd backend && node --test test/*.test.js` and
   `cd frontend && npx tsc --noEmit && npm run lint && npm run build`.

## 5. Owner actions (blocking)

1. Apply Supabase migrations in order (`0001 → 0002 → 0003 → 0005 → 0006`) — fixes DMs + creates
   storage buckets. (`0004` deferred; AI conversations remain SQLite.)
2. Replace/fix provider credentials: add `OPENAI_API_KEY`, workspace-scope Anthropic (or set
   `ANTHROPIC_WORKSPACE_ID`), replace invalid OpenRouter key, top up DeepSeek balance if desired.
3. Confirm storage bucket size limits/policies before media rollout.
 