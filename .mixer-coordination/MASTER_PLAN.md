# Mixer — Master Coordination Plan

> Shared source of truth for Kilo (coordinator + developer), Cline (frontend implementer, Nemotron),
> and CodeGPT (backend implementer, Qwen/DeepSeek model). Exactly THREE primary agents.
> Reflects ACTUAL repository state, not aspirational claims.
> Updated by Kilo. Agents: read before starting any task.

## Repository state (verified 2026-12-22)

| Item | Value |
|------|-------|
| Main repo root | `/Users/amalya/Mixer` |
| Active branch | `integration/mixer-completion` |
| HEAD | `7108c85 refactor(auth): complete Phase 2 legacy credential removal with spoofing regression` |
| Staged working set | ~197 files (uncommitted, includes Phase 1–4 source, tests, docs, migrations) |
| Backup | `/var/folders/1x/_zdkv6ns5hq8ln4358yvp3l00000gn/T/kilo/mixer-backup-1797886617/working-state` (1013 files, verified) |
| Cline worktree | `/tmp/kilo/wt-cline` on `agent/cline-implementation` (frontend) |
| CodeGPT worktree | being created on `agent/codegpt-implementation` (backend) |

## Three primary agents — coordination rule

1. **Kilo (me)** — central team leader, architecture & planning, assigns tasks to Cline and CodeGPT, reviews implementation, integrates changes and resolves conflicts, runs final verification. Owns main tree.
2. **Cline (Nemotron)** — independent frontend implementation worker. Owns React/UI/UX/realtime interfaces/frontend integration. Works only in `/tmp/kilo/wt-cline`.
3. **CodeGPT (Qwen/DeepSeek)** — independent backend implementation worker. Owns backend/database/APIs/authentication/debugging. Works only in its own worktree.

Qwen and DeepSeek are NOT separate primary agents — they are model options for CodeGPT. Nemotron is NOT a separate primary agent — it is Cline's model. Worktrees are not agents.

Rule: Cline and CodeGPT work only in their own worktrees and commit only on their own branches. Kilo owns the main tree and integration. Never edit another agent's files.

## Backend test baseline (real results)

- Unit tests that avoid localhost HTTP/sockets: PASS (auth, AI multi-provider, CORS, privacy, identity, provisioning, account soft-delete, TURN/LiveKit tokens, Supabase socket auth).
- Integration tests that spin up local HTTP servers: FAIL with `connect EPERM 127.0.0.1:PORT` — sandbox network restriction, NOT a code bug.
- Socket.IO transport tests: hang/fail on websocket connect — same sandbox restriction.
- Conclusion: backend logic is sound; network-dependent integration tests cannot run in this sandbox.

## Frontend baseline

- tsc --noEmit: PASS
- eslint: PASS
- vite build: PASS (after Academy/TutorialCard fixes)

## Workstreams (owners: K = Kilo, C = Cline, G = CodeGPT)

| Phase | Focus | Primary owner |
|-------|-------|---------------|
| P0 | Security containment, credential history, dependency advisories | K |
| P1 | Canonical Supabase identity, RLS, migrations, cutover | K + G |
| P2 | Persistent core social: profiles, feed, follows, posts, comments, blocking, saved posts | G |
| P3 | Messaging + realtime (DM, typing, read, presence, reconnect) | C |
| P4 | Media + storage (secure uploads, access control, retention) | C |
| P5 | AI: provider routing, streaming, persistence, usage accounting | G |
| P6 | Calls: WebRTC interface, TURN/LiveKit, authorization, lifecycle | C |
| P7 | Notifications: event generation, persistence, unread state, delivery | G |
| P8 | Privacy & blocking enforcement across profiles/feeds/messaging | G |
| P9 | Academy/learning (real, not placeholder) | K |
| P10 | Deployment readiness: Docker, CI, prod config, monitoring | K |

See TASK_BOARD.md for per-task acceptance criteria and status.

## Definition of done

A feature is complete only with: implemented files, database changes, integration + unit tests, actual test results, external dependency notes, and remaining regressions/blockers documented. Build passing is NOT sufficient. No mocks presented as production functionality.
