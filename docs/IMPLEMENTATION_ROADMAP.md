# Mixer Implementation Roadmap

This roadmap is evidence-based and phased. A build or source implementation alone does not mark a product feature complete.

## Current state

- **Repository state:** audit performed on `feature/mixer-integration-audit`. The worktree already contains substantial local changes across source, dependencies, tests and documentation; preserve and review those changes rather than resetting or replacing them. No production deployment or external service was accessed.
- **P0 security containment — Partially implemented:** `backend/.env` has been removed from the current branch and is ignored; the local working copy is preserved, but prior Git history still contains the secret-bearing revision. AI routes now require Supabase-token verification; AI input, request bodies, Socket.IO payloads, and image uploads are bounded. Upload signatures are checked. Legacy Socket.IO room joins/signals check SQLite chat membership. Rotate the exposed JWT credential and complete owner-approved history cleanup before release.
- **P1 architecture foundation — In progress:** Supabase is documented as canonical, migrations `0001`–`0005` exist, and the direct-chat RPC plus pgTAP negative cases are implemented. Disposable local Supabase pgTAP and loopback Chat/Storage integrations passed 49 assertions; live/deployed migration state and RLS remain UNVERIFIED. The new RPC is connected to the active persistent chat UI.
- **P1 AI isolation — Locally verified, live unverified:** added `0004_ai_conversations.sql` and a 20-assertion two-user pgTAP suite covering AI conversation, message, and usage cross-user isolation. The migration and test passed in the disposable local Supabase environment; deployment state remains UNVERIFIED.
- **Current verification (2026-12-17):** Backend tests passed 49 tests with one optional transport test skipped; frontend typecheck, lint and production build passed; clean temporary backend install loaded SQLite and passed. Supabase pgTAP and loopback integration evidence is local/disposable only. The backend audit remains blocked by one high `tar` advisory.

## Hyperversa audit: actual implementation versus target

The product and engine vision is defined in [MIXER_MASTER_PROMPT.md](../MIXER_MASTER_PROMPT.md). This is a source/documentation audit, not a claim of live-service verification:

| Workstream | What exists in the repository | Main gap before calling it operational |
|---|---|---|
| Identity and trust | Supabase auth/client paths, backend Supabase-token verification, security middleware and additive RLS migrations | Live identity and policy behavior is unverified; legacy SQLite identity consumers and account flows remain. |
| Social and profiles | Frontend pages/components and legacy backend modules for profiles, posts, follows and comments | Several active experiences still use local/demo state; reconcile product persistence and authorization with Supabase before expanding. |
| Messaging and realtime | Supabase chat/message schema and hooks; legacy Socket.IO handlers have SQLite membership checks | No verified end-to-end canonical path; avoid duplicate writes and validate the direct-chat RPC/RLS before wiring it into the active UI. |
| AI | DeepSeek request adapter, authenticated/rate-limited API foundation, and owner-isolated persistence migration/tests | Only one provider adapter is implemented; Anthropic is not implemented despite its SDK dependency. Disposable local RLS passed, but live provider/persistence and deployed RLS remain unverified; streaming, routing and cost controls are absent. |
| Calls | Local signaling/UI and source for TURN/LiveKit token issuance | No provider credentials or real network call verification; source routes do not establish active TURN/LiveKit service. |
| Media | Browser/local attachment flows, bounded backend upload handling and Supabase Storage schema/policies | Durable end-to-end upload, authorization, processing, delivery and retention are unverified. Cloudflare R2 is not configured. |
| Search and discovery | User-search component/hook and local dashboard filtering | No permission-aware universal index/ranking or verified personalized recommendation engine. |
| Notifications and personalization | Notification UI/browser notifications and theme/layout preferences | No verified delivery engine, push service or cross-device preference system. |
| Academy and developer tools | Academy/tutorial and bots/AI lab surfaces | Public knowledge indexing, authorized API/webhook integrations and operational usage controls remain incomplete. |
| Productivity and World | No complete persistent productivity or sourced public-information domain established | Not started; defer until identity, core social data and moderation/source policies are ready. |
| Analytics, SEO and growth | Documentation describes performance/security requirements | No verified product analytics, lifecycle/referral system, sitemap/SEO engine, Sentry activation or growth experiment system. |
| Infrastructure | Local Vite/Express development and deployment planning documents | No verified production hosting, Cloudflare/R2, AWS, LiveKit, Sentry, CI deployment or managed service configuration. |

Do not treat package presence, a UI surface, a token-issuance route, a migration file or a roadmap statement as proof that an external integration is configured or a user flow works end to end.

## Priority phases

| Priority | Milestone | Status | Exit criteria |
|---|---|---|---|
| **P0** | Secret containment and application security | Partially implemented | Rotate all exposed JWT credentials; owner-approved history cleanup; validate Supabase bearer auth against staging JWKS; test negative API access; review remaining dependency advisories; verify rate limits and upload rejection behavior. |
| **P1** | Canonical Supabase architecture foundation | In progress | Apply migrations to disposable local Supabase; pass pgTAP member/non-member cases; document legacy SQLite consumers and cutover/rollback; prove no uncontrolled dual writes. |
| **P2** | Authentication and profiles | Planned | Supabase-only identity in active flows; verified email/phone recovery behavior; authorization for profile visibility, privacy settings, and account deletion; browser and integration tests. |
| **P3** | Persistent one-to-one and group messaging | Planned | Wire the active UI to Supabase chats/messages; direct chat creation through the RPC; persisted ordering, pagination, deduplication, reconnect/error states; RLS tests with multiple users; no Socket.IO duplicate writes. |
| **P4** | Media and communities | Planned | Durable Supabase Storage uploads with content/size constraints and authorization; explicit community/group/channel roles and invitation flows; negative policy tests. |
| **P5** | Social features | Planned | Persist posts/comments/reactions/follows; privacy-aware feeds and discovery; pagination, indexes, abuse controls, and authorization integration tests. |
| **P6** | Multi-provider AI gateway | Partial foundation | Provider adapters, model capability registry, task routing/fallback, streaming, cost/token accounting, per-plan quotas, timeout/retry policy, prompt versions, and user-authorized tools. |
| **P7** | Calls and productivity | Planned | Select and verify LiveKit or another SFU; scoped call tokens, permission/cleanup flows, notifications/tasks, and end-to-end tests. |
| **P8** | Performance, QA, and deployment | Planned | Route-level code splitting, mobile/accessibility checks, measured Web Vitals, CI/security/database tests, monitoring, preview/production configuration, and rollback/runbooks. |
| **P9** | Public launch and sustained growth | Planned | Consent-aware onboarding and feedback, public SEO boundaries, meaningful-activation and retention measurement, opt-in referrals, localization, controlled rollout and ongoing product iteration. |

## Next milestone

**Validate P1 migrations in a disposable Supabase environment.** Supabase CLI, `psql` and `supabase/config.toml` are absent. Docker CLI is installed, but the sandbox denied access to the Docker daemon; no database was started. Use an approved disposable PostgreSQL/Supabase test environment, run migrations in order and the authored pgTAP suite, then fix policy/privilege issues before connecting `create_direct_chat` to the UI. Do not apply untested schema changes to production. After that, replace the active dashboard's local/demo messaging path with a bounded, authenticated Supabase messaging vertical slice.

### Growth and post-deployment scorecard

Instrument only after defining event semantics, consent, data minimization and retention. Use registrations as acquisition context, not as the success metric. Track onboarding completion, first meaningful interaction, DAU/MAU, D1/D7/D30 retention, invitations per active user, AI feature adoption, user satisfaction and infrastructure cost per active user. Use the results and direct user feedback to prioritize controlled improvements; do not use coercive contact import, spam invitations or opaque engagement optimization.
