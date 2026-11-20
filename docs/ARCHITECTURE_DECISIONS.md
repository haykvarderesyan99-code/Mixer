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
**Current state:** Supabase message hooks and schema exist but the active dashboard is still local/demo state. Legacy Socket.IO uses local JWTs and numeric SQLite membership; it is now membership-guarded but is not compatible with Supabase UUID identity. Retain only during transition and do not treat it as the canonical chat path.

## ADR-003: Server-side integrations require Supabase identity

**Status:** Accepted  
**Decision:** AI provider calls remain behind the backend. Protected AI routes verify Supabase access tokens (RS256/ES256 via configured JWKS; HS256 only via the server-side `SUPABASE_JWT_SECRET`). Never reuse the legacy `JWT_SECRET` to verify Supabase tokens, and never expose provider keys as frontend variables.  
**Current state:** A single DeepSeek adapter exists. This is not yet a multi-provider gateway; streaming, accounting, plan quotas, prompt versioning, and provider fallback remain future work.

## ADR-004: Authorization changes are additive, migration-based, and negatively tested

**Status:** Accepted  
**Decision:** Keep prior migrations intact. Add new idempotent migrations, minimize direct table writes, and test both member and non-member access using distinct identities.  
**Current state:** `0003_chat_authorization.sql` adds an idempotent direct-chat RPC and member-based RLS, restricts membership writes, and narrows media reads. Its paired pgTAP tests are authored but have not run: this repository has no Supabase CLI/configuration or `psql` in the current environment.

## ADR-005: Deployment remains provider-neutral

**Status:** Accepted  
**Decision:** A static Vite frontend may use Vercel or equivalent CDN hosting. The backend is deployed separately only while server-side integrations require it; persistent realtime workers, jobs, or media processing must use a hosting model that supports their lifecycle. Do not make product data or identity dependent on one frontend host.  
**Current state:** No deployment manifest exists. The Express process still starts Sequelize/SQLite, writes local uploads, and binds to loopback, so it is not ready for container or managed deployment.

## ADR-006: Historical credential cleanup requires rotation and owner-approved history handling

**Status:** Immediate action required  
**Decision:** Treat the tracked `backend/.env` JWT credential as exposed. The file is staged for index removal and ignored while preserving the local working copy. Rotate the credential in every environment where it may be used. Do not rewrite shared Git history without repository-owner approval.  
**Current state:** Current-tree containment is prepared; rotation and historical cleanup are not complete.
