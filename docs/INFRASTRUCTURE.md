# Mixer Infrastructure

## Current source evidence

- Express backend listens on localhost for local development.
- Frontend uses Vite and has Vercel-oriented build output under `frontend/dist`.
- No project Dockerfile or compose file was found in the active repository root.
- No Cloudflare, AWS, live Supabase, R2, LiveKit, or WAF configuration was verified.

## Production controls

- Keep database/admin ports private.
- Use non-root containers with minimal dependencies.
- Define read-only filesystems where feasible and write-only mounts for required uploads.
- Add health and readiness checks, resource limits, restart policy, and graceful shutdown.
- Restrict container capabilities and network egress.
- Keep secrets in approved secret stores outside images and source.
- Document backups, restore tests, scaling limits, and rollback.

## Approval boundary

No cloud resource, paid service, public firewall rule, or infrastructure mutation may be created without explicit authorization.
