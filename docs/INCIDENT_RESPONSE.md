# Mixer Incident Response

## Severity

- CRITICAL: active compromise or broad unauthorized data access.
- HIGH: likely exploitable vulnerability or serious auth/data boundary failure.
- MEDIUM: bounded abuse or security degradation.
- LOW: defensive improvement or low-impact finding.

## Workflow

1. Detect and verify the event.
2. Preserve a redacted timeline.
3. Triage scope, owner, and severity.
4. Contain only with authorized controls.
5. Eradicate the root cause.
6. Restore safe service.
7. Record impact and corrective actions.
8. Add regression tests and verify closure.

## Approval

AI may summarize evidence and recommend actions. AI does not rotate credentials, revoke users, change RLS, block IP ranges, disable deployments, or mutate production infrastructure without explicit human approval.
