# Mixer Implementation Roadmap

This roadmap is evidence-based and phased. A build or source implementation alone does not mark a product feature complete.

## Current state

- **P0 security containment — Partially implemented:** tracked `backend/.env` is staged for removal from the index, ignored going forward, and preserved locally. AI routes now require Supabase-token verification; AI input, request bodies, Socket.IO payloads, and image uploads are bounded. Upload signatures are checked. Legacy Socket.IO room joins/signals check SQLite chat membership. Rotate the exposed JWT credential and complete owner-approved history cleanup before release.
- **P1 architecture foundation — In progress:** documented Supabase as canonical, added an additive chat authorization/direct-chat migration and pgTAP negative cases, and updated frontend database types. SQL has not been applied or run. The new RPC is not connected to the active chat UI.
- **Current verification:** backend unit/syntax tests, frontend build/typecheck, and frontend lint passed. No live Supabase, provider, browser, deployment, or PostgreSQL/RLS run was performed. Root npm audit is clear after non-breaking fixes; backend npm audit still reports 10 advisories (1 critical, 5 high, 2 moderate, 2 low), with major upgrades required for the critical SQLite install chain and vulnerable Nodemailer line.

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

## Next milestone

**Validate P1 migration in a disposable Supabase environment.** Add/verify the local Supabase CLI configuration, run all migrations and the authored pgTAP suite, then fix any policy/privilege issues before connecting `create_direct_chat` to UI. Do not apply untested schema changes to production. After that, replace the active dashboard's local-only messaging path with a bounded, authenticated Supabase messaging vertical slice.
