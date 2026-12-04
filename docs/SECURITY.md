# Mixer Security Status

This document records verified and unverified security state. Source implementation is not live deployment evidence.

## Verified locally

- Backend unit and syntax suite: 11 tests passing.
- Frontend typecheck, lint, and build pass.
- `backend/.env` is not tracked in the current branch and remains ignored.
- Supabase AI bearer authentication unit tests pass.
- AI request validation unit tests pass.
- Legacy chat room and call membership checks exist in source.
- The AI RLS migration and 20-assertion pgTAP suite were added; neither is applied or run.
- The Socket.IO DM broadcast path now rechecks recipient membership before emission.

## Blocked or unverified

- Historical JWT secret rotation.
- Git history cleanup.
- Live Supabase JWKS verification.
- Live provider calls.
- Applied migration state.
- RLS test execution.
- Live Socket.IO/browser authorization.
- Docker/container scan.
- Cloudflare WAF/firewall state.
- Sentry, OpenTelemetry, Prometheus, and Grafana activation.
- Deployment, backup, restore, and disaster-recovery verification.
