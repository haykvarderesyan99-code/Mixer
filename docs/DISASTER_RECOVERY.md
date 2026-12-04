# Mixer Disaster Recovery

## Required plan

- Document Supabase/PostgreSQL backup scope and retention.
- Document R2/Supabase Storage object recovery.
- Document backend configuration and secret restoration.
- Document frontend rollback to a known artifact.
- Define recovery time objective and recovery point objective.
- Test restore procedures in non-production environments.
- Verify migration and RLS state after restoration.

## Rollback order

1. Stop or roll back the changed application artifact.
2. Preserve database/migration evidence.
3. Restore configuration and secrets from approved stores.
4. Restore data only to an explicitly authorized environment.
5. Run health, authentication, RLS, and smoke checks.
6. Record the release and incident state.

## Status

UNVERIFIED; no live backup or restore test has been performed.
