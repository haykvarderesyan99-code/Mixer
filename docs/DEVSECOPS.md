# Mixer DevSecOps

## Required CI checks

- Backend unit and syntax tests.
- Frontend typecheck, lint, tests, and build.
- Migration validation.
- pgTAP RLS tests against a disposable Supabase environment.
- Secret scanning.
- Dependency review and npm audit.
- SAST.
- Container build and image scan.
- License/supply-chain review.
- Deployment readiness and rollback validation.

## CI principles

- Use least-privilege repository and workflow permissions.
- Pin third-party actions to reviewed commit SHAs for release workflows.
- Keep production and staging secrets separate.
- Require environment approval for deployment.
- Never print secrets or write them to source or CI logs.
- Produce reproducible artifacts and verify the built commit.
- Do not infer production release success from build success.

## Current CI

Mixer has a project-owned GitHub Actions workflow at `.github/workflows/mixer-ci.yml`. It currently runs backend tests, frontend typecheck/lint/build, Vercel static-output validation and a Gitleaks full-history secret scan. Dependency reporting is summary-only for root/frontend packages, while the backend audit is a blocking security gate; the current high `tar` advisory makes that gate fail until a safe upstream dependency resolution is applied. Live migration and deployment jobs remain blocked until a disposable test environment and approved deployment configuration exist.
