# Mixer — Dual-Agent Runbook

> Coordination guide for running multiple AI agents simultaneously on the Mixer codebase. Covers work assignment, conflict avoidance, merge protocol, and communication patterns.

## Overview

Mixer development uses a **primary + specialist** model:
- **Primary agent** (e.g., Gemini) — owns the overall task list, creates branches, coordinates, runs lint/build/tests, writes commits
- **Specialist agents** (e.g., Claude) — work on specific isolated modules, report results to primary agent

## Work Assignment Protocol

### 1. Task Partitioning

Before starting parallel work, the primary agent divides tasks by **module boundary**:

| Module | Files Owned | Agent |
|--------|------------|-------|
| Backend auth | `backend/src/auth/` | Agent A |
| Backend chat | `backend/src/chat/`, `backend/index.js` | Agent A |
| Frontend chat UI | `frontend/src/components/ChatWindow.tsx`, `App.tsx` | Agent B |
| Frontend profile | `frontend/pages/profile.tsx`, `frontend/src/lib/profiles.ts` | Agent B |
| Supabase migrations | `supabase/migrations/` | Agent A |
| Documentation | `*.md`, `docs/` | Primary |

### 2. File Ownership Rules

- **One agent per file** at any given time
- Declare ownership at the start of each session in `docs/AGENT_SESSION.md`
- Never edit a file being worked on by another agent
- Merge branches before moving to shared files

### 3. Session Log Format

Each agent should log its session in `docs/AGENT_SESSION.md`:

```markdown
## Session: 2026-11-04 Agent-B
- Working on: frontend/pages/profile.tsx, frontend/src/lib/profiles.ts
- Branch: feature/profile-page-real-data
- Status: In progress
- Blocking: None
```

---

## Branch Strategy

```
main (protected)
└── feature/mixer-implementation  (long-running integration branch)
    ├── feature/chat-realtime      (agent-specific branch)
    ├── feature/profile-wiring     (agent-specific branch)
    └── feature/post-feed-api      (agent-specific branch)
```

### Merge Order
1. All agent branches merge into `feature/mixer-implementation` via local merge
2. Primary agent resolves any conflicts
3. Only primary agent merges `feature/mixer-implementation` → `main` after review

---

## Conflict Avoidance

### High-Risk Files (coordinate carefully)
- `frontend/src/main.tsx` — adds routes; always check existing routes first
- `frontend/src/App.tsx` — large state file; keep changes minimal and focused
- `backend/config/database/index.js` — model registry; add imports at the bottom
- `backend/config/routes.js` — route registration
- `backend/index.js` — Socket.IO events; add new event handlers in separate blocks
- `frontend/src/types/database.ts` — shared types; add, never remove

### Safe Files (edit freely)
- New component files in `frontend/src/components/`
- New page files in `frontend/pages/`
- New backend module files in `backend/src/<newmodule>/`
- Documentation files `*.md`
- New Supabase migration files (numbered sequentially)

---

## Communication Protocol

### Between Agents
Agents communicate state through:
1. **Git commits** — commit messages describe what was done and what remains
2. **`docs/AGENT_SESSION.md`** — per-session status file (not committed to `main`)
3. **`FEATURES.md`** — update status icons when features are completed
4. **`TODO` comments** in code — `// TODO(agent-B): connect to real data`

### Status Reporting Format
When an agent completes a task, it should report:
```
COMPLETED: <feature description>
FILES: list of files changed
TESTS: lint ✅ / typecheck ✅ / build ✅ / backend-start ✅
COMMIT: <hash>
NEXT: <what should happen next>
```

---

## Merge Protocol

### Before Merging
1. Run full lint: `cd frontend && npm run lint`
2. Run typecheck: `cd frontend && npx tsc --noEmit`
3. Run build: `cd frontend && npm run build`
4. Start backend: `cd backend && node index.js` (should not throw)
5. Check no `.env` or secrets in diff: `git diff HEAD -- backend/.env`
6. Check FEATURES.md is updated

### Merge Command Sequence
```bash
# From integration branch
git fetch origin
git merge --no-ff feature/chat-realtime -m "feat(chat): connect ChatWindow to Socket.IO"
# Resolve conflicts if any
npm run lint
npm run build
git commit --amend --no-edit  # update if needed
```

---

## Testing Standards

| Test Type | Command | Required Before Merge |
|-----------|---------|----------------------|
| TypeScript | `cd frontend && npx tsc --noEmit` | ✅ Required |
| ESLint | `cd frontend && npm run lint` | ✅ Required |
| Frontend build | `cd frontend && npm run build` | ✅ Required |
| Backend startup | `cd backend && node --check index.js` | ✅ Required |
| Unit tests | (TBD — vitest) | 📋 When available |
| E2E tests | (TBD — playwright) | 📋 When available |

---

## Emergency Procedures

### If you break the build
1. Stop all further changes
2. `git stash` or `git checkout -- <broken-file>` to revert
3. Report the issue in a code comment or `docs/AGENT_SESSION.md`
4. The primary agent will triage

### If there's a merge conflict
1. Never use `git merge --strategy=ours` on shared files
2. Manually resolve, keeping both agents' changes where possible
3. Run all tests after resolution
4. Commit with message: `chore: resolve merge conflict in <file>`

### If a secret is accidentally staged
1. `git reset HEAD <file>` immediately
2. Do NOT commit
3. Add the file to `.gitignore` if not already there
4. Report to the user immediately — the secret may need rotation

---

## Coordination Checklist

Before starting a new feature:
- [ ] Check FEATURES.md for current status
- [ ] Check AGENT_SESSION.md for active work by other agents  
- [ ] Confirm no other agent is editing the same files
- [ ] Create a feature branch from `feature/mixer-implementation`
- [ ] Declare ownership in AGENT_SESSION.md

After completing a feature:
- [ ] Update FEATURES.md status to ✅
- [ ] Lint + typecheck + build passing
- [ ] Backend starts without errors
- [ ] Commit with descriptive message
- [ ] Update AGENT_SESSION.md status to "Done"
- [ ] Notify primary agent to merge

