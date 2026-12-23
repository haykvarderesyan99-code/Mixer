# Mixer Architecture Decisions

These decisions capture the intended architecture and current transition state. An accepted direction is not evidence that the implementation is complete.

## ADR-001: Supabase is the canonical identity and product database

**Status:** Accepted  
**Decision:** Supabase Auth owns user identity; Supabase PostgreSQL is the canonical product database. Supabase Storage is the target durable media store. New product features must use versioned migrations and RLS.  
**Rationale:** This follows the product directive and avoids production dual-writes between UUID-based Supabase and integer-ID SQLite.  
**Current state:** Frontend auth/profile paths use Supabase, but legacy Express modules still consume Sequelize/SQLite. Do not remove them until each consumer has a migration, cutover, and rollback plan.

## ADR-002: Supabase Realtime is the message event path

**Status:** Accepted for new product flows  
**Decision:** Persist messages in Supabase PostgreSQL and use Supabase Realtime for message change delivery. Do not create a second production message store or duplicate Socket.IO message writes.  
**Current state:** The canonical Socket.IO chat identifier is now a validated Supabase UUID. Chat membership is rechecked through Supabase REST with the authenticated Supabase access token, and message writes are persisted to Supabase `public.messages`; legacy numeric chat IDs and SQLite membership rows are not accepted by the Socket.IO DM/call path.

**Authenticated dashboard slice:** [PersistentChatWorkspace.tsx](/Users/amalya/Mixer/frontend/src/components/PersistentChatWorkspace.tsx) uses Supabase profile search, `create_direct_chat`, RLS-protected message reads/inserts, and a Supabase Realtime insert subscription. A loopback API integration test verified persistence and member/non-member access against disposable local Supabase; live Realtime event delivery remains UNVERIFIED. The authenticated dashboard hides browser-only posts, stories, contacts and demo chat panels. Broader social persistence and deployed Supabase behavior remain UNVERIFIED.

**Identity boundaries:** Supabase `auth.users.id` / `profiles.id` (UUID) is the canonical identity for Supabase-authenticated users. Legacy Express REST uses numeric `Users.id` as an internal compatibility identifier only. The SQLite `Users.supabase_id` column (nullable, unique, no `email` column on `Users`) is the explicit conversion boundary:
- Provisioning (`POST /auth/supabase-provision`) derives the UUID strictly from the verified Supabase JWT `sub` claim, never from request body fields, and never links accounts by `email` or `username`. Username collisions fall back to a unique `supabase_*` handle without touching existing legacy users.
- Account linking (`IdentityService.linkSupabaseToLegacy`) is not exposed via HTTP until dual-identity authentication is implemented; it is transactional, refuses to overwrite an existing different `supabase_id`, and rejects conflicting claims. Unlinking (`IdentityService.unlinkSupabase`) refuses to remove `supabase_id` if the account has no legacy password credential.
- Frontend [auth.tsx](/Users/amalya/Mixer/frontend/src/lib/auth.tsx) invokes `POST /auth/supabase-provision` on Supabase session restoration/change to obtain `legacyToken` (exposed via `AuthContext`); `frontend/src/api.ts` legacy REST wrappers do not yet attach `legacyToken` automatically and remain deprecated pending P3/P4 cutover.
- Socket.IO [socketAuth.js](/Users/amalya/Mixer/backend/lib/socketAuth.js) (`createSocketAuthMiddleware`) accepts verified Supabase access tokens directly (`authType: "supabase"`, `accessToken` set, `resolvedUserId` = canonical UUID) or legacy numeric JWTs only when `IdentityService.resolveSupabaseUserFromLegacy` resolves a valid `supabase_id` (`authType: "legacy"`, `accessToken: null`); unmapped legacy users (`supabase_id = NULL`) fail closed at handshake, and legacy sockets fail closed on Supabase chat/call room checks because `accessToken` is `null`.

**Room and reconnection rules:** DM rooms are `chat:<supabase-chat-uuid>` and call rooms are `call:<supabase-chat-uuid>`. Handshake authentication and every protected join/send/invite/answer/ICE/hangup operation revalidate the Supabase UUID and membership. Recipients are reauthorized immediately before delivery, revoked recipients are removed from stale rooms, and the frontend re-emits pending chat/call joins after Socket.IO reconnect.

**P2 remediation contract:** Protected Socket.IO operations use centralized room authorization [socketRoomAuthorization.js](/Users/amalya/Mixer/backend/lib/socketRoomAuthorization.js). Call joins reauthorize existing peers before `call:peer-joined`, and all call signaling and DM delivery reauthorize or remove recipients before emission. The frontend [useSocket.ts](/Users/amalya/Mixer/frontend/src/hooks/useSocket.ts) is the canonical hook for Socket.IO, [CallPanel.tsx](/Users/amalya/Mixer/frontend/src/components/CallPanel.tsx) uses Supabase session tokens, and demo/non-UUID room IDs are rejected. Reconnection re-emits only pending chat/call room joins, and sign-out disconnects the active socket through token removal.

**Chat-version object authorization:** Legacy chat-version GET and POST routes require a positive safe-integer chat ID and SQLite membership for the authenticated numeric user. This is a member-only compatibility feature; it is not evidence of Supabase RLS or live Socket.IO authorization.

**Call join acknowledgement:** [socketRoomAuthorization.js](/Users/amalya/Mixer/backend/lib/socketRoomAuthorization.js) returns without joining or acknowledging when membership authorization fails. On success it joins the room, emits `call:joined`, then checks existing peers. Unit and real transport coverage verify the ordering; the transport test passes locally with an authorized first participant and no pre-existing peer. External/live membership remains UNVERIFIED.

**Profile privacy:** Migration `0005_profile_privacy.sql` adds `profiles.is_private`, replaces the broad authenticated profile-select policy created in `0001_foundation.sql`, and replaces `create_direct_chat` with a privacy-aware implementation. Owners can read their own rows and authenticated users can read rows where `is_private` is false. Chat membership does not authorize private-profile reads. Existing conversation members can reopen a conversation after privacy is enabled; a known private profile ID cannot start a new conversation, and the RPC does not restore a removed membership. Four checked-in pgTAP suites passed locally (49 assertions); the loopback Chat API integration also passed against disposable Supabase. Deployed policy state remains UNVERIFIED. Storage media is owner-folder scoped; chat-member access to shared attachments is not implemented or verified.

## ADR-003: Server-side integrations require Supabase identity

**Status:** Accepted  
**Decision:** AI provider calls remain behind the backend. Protected AI routes verify Supabase access tokens (RS256/ES256 via configured JWKS; HS256 only via the server-side `SUPABASE_JWT_SECRET`). Never reuse the legacy `JWT_SECRET` to verify Supabase tokens, and never expose provider keys as frontend variables.  
**Current state:** A single DeepSeek adapter exists. This is not yet a multi-provider gateway; streaming, accounting, plan quotas, prompt versioning, and provider fallback remain future work.

## ADR-004: Authorization changes are additive, migration-based, and negatively tested

**Status:** Accepted  
**Decision:** Keep prior migrations intact. Add new idempotent migrations, minimize direct table writes, and test both member and non-member access using distinct identities.  
**Current state:** `0003_chat_authorization.sql` adds an idempotent direct-chat RPC and member-based RLS, restricts membership writes, and narrows media reads. `0005_profile_privacy.sql` replaces the RPC after adding `profiles.is_private`, preserving visibility and membership-revocation boundaries. Four pgTAP suites pass locally (49 assertions), with loopback Chat and Storage API integrations also passing. All four pgTAP suites passed again locally (49 assertions total) on 2026-12-17 after replaying `0002` in a rolled-back transaction. `0002` creates its chat-select policy after `chat_members` exists and guards Realtime publication additions against duplicate membership; full migration replay passed in a rolled-back transaction against the disposable local post-migration schema; remote migration state remains UNVERIFIED. Deployed policy state remains UNVERIFIED. Storage media is owner-folder scoped; chat-member access to shared attachments is not implemented or verified.

## ADR-005: Deployment remains provider-neutral

**Status:** Accepted  
**Decision:** A static Vite frontend may use Vercel or equivalent CDN hosting. The backend is deployed separately only while server-side integrations require it; persistent realtime workers, jobs, or media processing must use a hosting model that supports their lifecycle. Do not make product data or identity dependent on one frontend host.  
**Current state:** Root `vercel.json` installs root and frontend dependencies from their separate lockfiles, runs the existing root `npm run build`, serves `frontend/dist`, and rewrites SPA deep links to `/index.html`; JSON validation and the root production build pass locally. This prepares static frontend preview configuration only. The Vercel project root/settings and runtime routing are still unverified because read-only project inspection returned 403. Express initializes Sequelize/SQLite, writes local uploads, binds to `127.0.0.1`, and serves Socket.IO on the same process. That backend is not ready for managed ingress or a serverless-only deployment; production API and persistent Socket.IO hosting still need a separately verified deployment target.

## ADR-006: Historical credential cleanup requires rotation and owner-approved history handling

**Status:** Immediate action required  
**Decision:** Treat the formerly tracked `backend/.env` JWT credential as exposed. The file has been removed from the current branch and is ignored; the local working copy is preserved. Rotate the credential in every environment where it may be used. Do not rewrite shared Git history without repository-owner approval.
**Current state:** Current-tree containment is committed; credential rotation and historical cleanup are not complete.
