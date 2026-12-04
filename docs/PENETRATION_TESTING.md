# Mixer Authorized Penetration Testing

## Authorization boundary

Testing is restricted to local, disposable, staging, or explicitly authorized Mixer assets. Production destructive testing is prohibited.

No stealth, persistence, credential theft, evasion, third-party scanning, denial-of-service testing, or database deletion is approved.

## Approved workflow

- OWASP ASVS review.
- OWASP Top 10 API/authentication/authorization cases.
- RLS and cross-user pgTAP tests.
- Dependency and lockfile audits.
- Secret scanning.
- Container and image scanning.
- SAST and staged DAST.
- TLS and security-header validation.

## Candidate tools

- OWASP ZAP
- Semgrep
- Trivy
- Gitleaks
- npm audit
- GitHub dependency review
- Controlled API fuzzing

## Required report fields

- Authorization scope and test window.
- Environment and commit tested.
- Test case and result.
- Reproducible evidence.
- Severity and confidence.
- Remediation owner.
- Retest and final state.

## Status

UNVERIFIED: no live target or scanner run was performed by this repository reconciliation.
