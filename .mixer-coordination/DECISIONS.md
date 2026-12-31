# Mixer — Decisions Log

| ID | Date | Decision | Rationale | Status |
|----|------|----------|-----------|--------|
| DEC-1 | 2026-12-22 | Qwen works only in `/private/tmp/kilo/wt-qwen` on `agent/qwen-implementation`; never modifies main tree's staged files. | Avoid clobbering the large uncommitted staged work owned by other agents/the owner. | Accepted |
| DEC-2 | 2026-12-22 | Cline works only in `/tmp/kilo/wt-cline` on `agent/cline-implementation`; never modifies main tree's staged files. | Same as DEC-1. | Accepted |
| DEC-3 | 2026-12-22 | Live AI provider connectivity is BLOCKED (no keys in any tree); AI adapters tested with mock fetch only. Do not fabricate live success. | No `DEEPSEEK/ANTHROPIC/OPENAI/GROQ/GEMINI` keys present. | Accepted |
| DEC-4 | 2026-12-22 | Remote Supabase/PostgreSQL RLS is BLOCKED (no CLI/credentials); do not claim verified from SQL files or mocks. | `supabase` CLI absent; no remote credentials. | Accepted |
| DEC-5 | 2026-12-22 | Migration scripts run only against isolated temp DBs in tests; production SQLite is never migrated by tests. | Preserve the existing legacy users and all data. | Accepted |
| DEC-6 | 2026-12-22 | Integration of the main tree's ~197 staged files is a Kilo decision (commit vs branch), not a Qwen/Cline action. | Divergence resolved by coordinator. | Accepted |
| DEC-7 | 2026-12-22 | Network-dependent integration test failures (`connect EPERM`) are treated as environmental blockers, not code regressions. | Sandbox blocks localhost HTTP/socket connections. | Accepted |
