# Mixer — API Keys & External Providers Audit

> **Implementation follow-up:** Backend `.env.example` now names `SUPABASE_URL`, optional `SUPABASE_JWT_SECRET` (only for Supabase HS256 access tokens), and `DEEPSEEK_API_KEY`; values remain blank. The AI API no longer returns an echo/fallback response when the provider key is absent. Supabase signing keys are resolved from the configured project's JWKS for RS256/ES256 tokens. No secret values belong in this document or any `VITE_*` variable; live provider/JWKS configuration remains unverified.

> **Security Mandate:** Never print secret values or expose credentials in reports or repositories.  
> **Date:** November 12, 2026  
> **Status:** Source and tracked-environment review; no live provider integration test was run.

---

## 1. Environment Variable Reference Checklist

| Provider | Exact Environment Variable Name | Location | Feature Utilizing It | Configuration Exists in Local Env? | Integration Tested & Verified? |
|---|---|---|---|---|---|
| **Supabase Cloud** | `VITE_SUPABASE_URL` | Frontend build env | Auth, PostgreSQL, Storage, Realtime | **Example only**; no frontend `.env.local` was found | **NOT TESTED**; example publishable key is a placeholder |
| **Supabase Cloud** | `VITE_SUPABASE_PUBLISHABLE_KEY` | Frontend build env | Supabase client and RLS-scoped requests | **Placeholder only** in `frontend/.env.example` | **NOT TESTED**; `supabaseConfigured` remains false for that placeholder |
| **Supabase Backend Auth** | `SUPABASE_URL` | Backend runtime env | AI bearer-token issuer and JWKS endpoint | Blank in `backend/.env.example`; no runtime value verified | **NOT TESTED** against a live Supabase project |
| **Supabase JWT Signing Secret** | `SUPABASE_JWT_SECRET` | Backend runtime env only | Verify Supabase HS256 access tokens when that signing mode is enabled | Blank in `backend/.env.example`; only needed for HS256 | **NOT TESTED**; never expose as a frontend variable |
| **Backend REST API** | `VITE_API_URL` | Frontend build env | REST/AI/Socket.IO endpoints | **Example only**; code defaults to localhost | **NOT TESTED** against a deployed backend |
| **Mixer Branding** | `VITE_MIXER_LOGO_URL` | Frontend build env | Optional BrandMark image | **Optional**, empty in example | **NOT TESTED**; SVG fallback is present in source |
| **GIPHY API** | `VITE_GIPHY_API_KEY` | Frontend build env | GIF search and trending picker | **Placeholder only** in `frontend/.env.example` | **NOT TESTED** with a valid GIPHY key |
| **DeepSeek AI** | `DEEPSEEK_API_KEY` | Backend runtime env | Server-side AI requests | Blank entry in `backend/.env.example`; no runtime provider key was verified | **NOT TESTED**; absent key now fails closed with 503, no echo fallback |
| **JWT Server Secret** | `JWT_SECRET` | Backend runtime env | Legacy Express JWT signing and Socket.IO auth | Was present in tracked `backend/.env`; removed from current branch, local file preserved/ignored; history remains | **SECURITY ACTION REQUIRED**; rotate it and follow owner-approved history cleanup |
| **Backend Port** | `PORT` | Backend runtime env | Express/Socket.IO listener | Example only; defaults to `4002` | **NOT TESTED** in deployment; listener currently binds loopback |
| **CORS Client Origin** | `CLIENT_ORIGIN` | Backend runtime env | Express and Socket.IO origin checks | Example only; default origins are local development addresses | **NOT TESTED** for a production domain |
| **SQLite Database Name** | `DB_NAME` | Backend runtime env | Legacy Sequelize SQLite file | Example only; defaults to `database.sqlite` | **NOT TESTED**; not a recommended persistent production store |
| **Node Environment** | `NODE_ENV` | Backend runtime env | Production/development behavior | Read by source; no value was found in the tracked backend env | **NOT TESTED**; production must explicitly set it |
| **Email Host/User/Password** | `GMAIL_HOST`, `GMAIL_USER`, `GMAIL_PASS` | Backend runtime env | Legacy Nodemailer module | Names are read by `backend/lib/mailer.js`; not supplied by `backend/.env.example` | **NOT TESTED**; reset/verification flows do not call a registered email endpoint |
| **SMS Gateway** | No provider variables found | Backend / Supabase | Phone verification and SMS notifications | **MISSING** | **NOT IMPLEMENTED** |
| **Cloudflare Turnstile** | `VITE_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Frontend & Backend | Bot mitigation & CAPTCHA replacement on signup/signin | **MISSING** (not implemented in code) | **NO** (feature missing) |
| **LiveKit SFU (Calls)** | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Frontend & Backend | Multi-party audio/video calls and screen sharing SFU | **MISSING** (variable names not referenced in code) | **NO** (using custom Socket.IO mesh) |
| **Sentry Monitoring** | `VITE_SENTRY_DSN`, `SENTRY_DSN` | Frontend & Backend | Real-time crash reporting and performance telemetry | **MISSING** (variable names not referenced in code) | **NO** (feature missing) |
| **Web Push (VAPID)** | `VITE_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Frontend & Backend | Background browser push notifications when tab closed | **MISSING** (variable names not referenced in code) | **NO** (in-app alerts only) |

---

## 2. In-Depth Provider Status Analysis

### 2.1 Supabase Cloud
- **Frontend Keys:** `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
- **Status:** Client wiring exists. The checked-in example contains a placeholder key, so it does not demonstrate a configured or live Supabase project.
- **Security Check:** Publishable/Anon keys are intended for browser exposure with Row Level Security (RLS) enforcement. The high-privilege `SUPABASE_SERVICE_ROLE_KEY` is **NOT** present in frontend code (correct practice).

### 2.2 DeepSeek AI
- **Backend Key:** `DEEPSEEK_API_KEY`.
- **Status:** Server-side gateway code exists in `backend/src/ai/ai.service.js`; `/ai/chat` and `/ai/generate` require `requireSupabaseUser` in `backend/src/ai/ai.router.js`, with per-user AI rate limiting.
- **Security Check:** Zero exposure of `DEEPSEEK_API_KEY` in frontend bundles, network headers, or client requests. The frontend communicates with the local proxy at `/ai/chat`.

### 2.3 GIPHY API
- **Frontend Key:** `VITE_GIPHY_API_KEY`.
- **Status:** Referenced in `frontend/src/components/GifPicker.tsx`; only the placeholder is supplied in the example. The picker displays “Powered By GIPHY,” but no GIPHY attribution component/link is present and the selected GIF is reduced to a media URL in the demo chat.
- **Action Required:** `frontend/.env.example` provides `your_giphy_api_key_here`. A valid SDK key from GIPHY Developers is required for the picker to return live trending GIFs.

### 2.4 Nodemailer / SMTP
- **Backend Keys:** `backend/lib/mailer.js` reads `GMAIL_HOST`, `GMAIL_USER`, and `GMAIL_PASS`. The checked-in `backend/.env.example` only documents `PORT`, `JWT_SECRET`, `CLIENT_ORIGIN`, and `DB_NAME`.
- **Status:** No SMTP values are documented in the template. The mailer calls `verify()` at module load and logs an error if unconfigured; current auth UI uses Supabase and no email recovery route is registered.
- **Action Required:** Normalize environment variable names in `backend/lib/mailer.js` to match standard `EMAIL_*` naming convention, or route emails through Supabase Auth's built-in SMTP service.

### 2.5 LiveKit WebRTC
- **Status:** Currently, Mixer attempts 1-to-1 WebRTC signaling over Socket.IO using public STUN.
- **Action Required:** For reliable call connectivity across mobile networks and enterprise firewalls (Symmetric NAT) as well as multi-party calls, LiveKit credentials (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`) must be added to `backend/.env` to issue join tokens.

### 2.6 Cloudflare Turnstile
- **Status:** Unimplemented.
- **Action Required:** To protect `/auth/signup` and `/auth/signin` against automated bot accounts and credential stuffing, add `VITE_TURNSTILE_SITE_KEY` and verify token server-side with `TURNSTILE_SECRET_KEY`.

## 3. Validation Notes

- The environment scan found exactly these frontend build variables: `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_MIXER_LOGO_URL`, and `VITE_GIPHY_API_KEY`.
- Backend source reads `PORT`, `CLIENT_ORIGIN`, `JWT_SECRET`, `NODE_ENV`, `DB_NAME`, `DEEPSEEK_API_KEY`, and `GMAIL_HOST`/`GMAIL_USER`/`GMAIL_PASS`.
- No provider request, authentication round-trip, or live SMTP/GIPHY/DeepSeek integration was tested. The successful frontend build is not evidence that these services are configured.
- The previously tracked `backend/.env` must be handled as a leaked secret: it is removed from the current branch and the local file is preserved/ignored, but the historical commit remains. Rotate the key outside this report and obtain owner approval for history cleanup. No secret value is reproduced here.
