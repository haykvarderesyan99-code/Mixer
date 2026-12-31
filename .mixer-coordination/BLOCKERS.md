# Mixer — Blockers

| ID | Blocker | Impact | Owner | Status | Resolution path |
|----|---------|--------|-------|--------|-----------------|
| B1 | Sandbox network restriction: `connect EPERM` on localhost HTTP/socket connections | HTTP/socket integration tests cannot run; cannot verify realtime delivery end-to-end locally | Kilo (env) | OPEN | Cannot resolve locally; document as environmental. Use isolated SQLite unit tests that avoid network. Verify socket logic via unit tests of handlers where possible. |
| B2 | No live AI provider keys | AI provider calls not live-tested; fallback path untested with real provider | Qwen | OPEN | Mock-fetch unit tests only. Live testing requires owner-approved keys. |
| B3 | No remote Supabase credentials / `supabase` CLI absent | Deployed RLS and migration state unverified; cannot run pgTAP against live Supabase | Kilo (owner) | OPEN | Disposable local PostgreSQL only. Remote verification requires owner-approved access. |
| B4 | Backend `tar` dependency advisory (high) | `npm audit` fails on backend; release gate blocked | Kilo | OPEN | Requires `sqlite3`/`node-gyp` upgrade or tar 8 override; Node 20 CI constrains node-gyp options. Needs owner approval for breaking dependency change. |
| B5 | Frontend not yet re-verified after staged changes | tsc/lint/build may have regressions | Kilo | IN PROGRESS | Run `cd frontend && npx tsc --noEmit && npm run lint && npm run build` |
