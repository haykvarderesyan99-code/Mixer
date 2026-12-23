# Mixer Security Status

This document records verified and unverified security state. Source implementation is not live deployment evidence.

## Verified locally (source + unit tests)

- Backend unit and syntax suite: 49 tests passing, with one optional real-transport test skipped by default.
- Frontend typecheck, lint, and build pass.
- `backend/.env` is not tracked in the current branch and remains ignored.
- Supabase AI bearer authentication unit tests pass.
- AI request validation unit tests pass.
- Legacy chat room and call membership checks exist in source.
- The AI RLS migration and 20-assertion pgTAP suite were applied and passed only in a disposable local PostgreSQL/Supabase environment.
- The Socket.IO DM broadcast path now rechecks recipient membership before emission.
- Socket.IO handshake now accepts Supabase access tokens (RS256/JWKS) in addition to legacy HS256 JWTs, resolving the auth/call transport mismatch. Legacy JWT paths remain supported for backward compatibility.
- Private-profile visibility middleware fails closed (HTTP 503) when the follow check cannot be verified, instead of sending the original unredacted response.
- Account email/password/deletion endpoints return explicit 501 "not implemented" rather than fabricated success responses; real operations are deferred to the account lifecycle milestone.

## Blocked or unverified

- Historical JWT secret rotation.
- Git history cleanup.
- Live Supabase JWKS verification.
- Live provider calls.
- Applied migration state.
- Deployed RLS policy execution (four pgTAP suites passed only in a disposable local Supabase/PostgreSQL environment).
- Live Socket.IO/browser authorization.
- Docker/container scan.
- Cloudflare WAF/firewall state.
- Sentry, OpenTelemetry, Prometheus, and Grafana activation.
- Deployment, backup, restore, and disaster-recovery verification.
- Socket.IO DM/chat operations with Supabase UUID identities (numeric ID split persists until P2/P3 data model migration).
- Account email change, password change, and deletion are not yet implemented (return 501); real operations are P4.
