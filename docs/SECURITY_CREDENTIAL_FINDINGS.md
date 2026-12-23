# Mixer Credential Findings

**Date:** 2026-12-17  
**Environment:** Local repository and local disposable test scratch environments  
**Scanner:** Gitleaks module v8.30.0, run locally with `--redact=100`  
**Scope:** 86 reachable commits in the local repository; current-source scan limited to backend source/lib/tests, frontend source, Supabase migrations/tests, `.github`, and selected project documentation.

No secret values are recorded in this report.

## Historical findings

The full local-history scan reported 18 matches.

| Finding | Count | Classification | Evidence | Status |
|---|---:|---|---|---|
| `backend/.env` `JWT_SECRET` | 7 | Potentially real credential | The file was tracked in seven historical revisions and contains a generic API-key match. | ACTIVE STATUS UNVERIFIED |
| `backend/src/auth/auth.docs.yaml` abbreviated JWT example | 7 | False positive/documentation fixture | The example is a visibly abbreviated placeholder token used in API documentation. | Not a credential |
| `AGENTS.md` environment placeholder | 4 | False positive/documentation placeholder | Placeholder syntax records environment variable names and example values, not live credentials. | Not a credential |

### Historical `backend/.env` commits

The following commits contain a historical `JWT_SECRET` match in `backend/.env`:

- `10cd44ac54c8dcb85a827ae27ad768e99fdbf6a7`
- `246c070efd97f2c7ed88cfcbf7ba4d2228bb6d73`
- `31508ffa2e24e960950005189e90d8649505ce0f`
- `6213dbf9e6f8d61cc9dfafa78b63fef533619ef1`
- `635251bdf0f085578c11dae78423b4f9e424bc5a`
- `cbcb84031ca7c50f6adfeccfe568428554c8eca7`
- `cdb8189bcc456df973a8063f36ae3a8c43d21080`

The file was removed from the current tracked tree in later commits. Removal and ignore rules do not revoke or remove historical copies.

The historical credential's:

- Current active status: **UNVERIFIED**
- Rotation status: **NOT VERIFIED**
- Remote-host exposure: **UNVERIFIED**
- Copy/build/log exposure: **UNVERIFIED**
- Git-history cleanup approval: **NOT APPROVED**

## Current-source findings

A Gitleaks v8.30.0 source-only scan of the scratch source copy reported one match:

- `backend/src/auth/auth.docs.yaml:78`
- Rule: `generic-api-key`
- Classification: False positive/documentation fixture

No matching live `JWT_SECRET`, provider key, Supabase service-role key, TURN secret, LiveKit secret or private key was identified in the requested source scope.

## Scan commands

Historical:

```text
gitleaks git /Users/amalya/Mixer --log-opts="--all" --redact=100 --report-format json --report-path -
```

Historical environment-only check:

```text
gitleaks git /Users/amalya/Mixer --log-opts="--all -- backend/.env" --redact=100 --report-format json --report-path -
```

Current source:

```text
gitleaks detect --no-git --source <scratch-copy-of-selected-source-paths> --redact=100 --report-format json --report-path -
```

The scratch source copy excluded `node_modules`, build outputs, caches, temporary directories, database files and binary assets.

## Owner-controlled rotation checklist

1. Confirm whether `JWT_SECRET` remains configured anywhere active.
2. Identify every deployment, local environment, process and secret store that uses the historical value.
3. Generate a replacement secret outside the repository.
4. Rotate legacy REST, provisioning and Socket.IO verification in a coordinated maintenance window.
5. Reject tokens signed with the previous secret.
6. Revoke or remove copies found in shell history, CI variables, backups and local `.env` copies.
7. Obtain explicit repository-owner approval before history rewrite.
8. If history rewrite is approved, coordinate a push freeze and protected-branch/tag procedure.
9. Add Gitleaks blocking to source and history workflows after false-positive allowlisting is reviewed.

No credential was rotated and no history rewrite was performed.
