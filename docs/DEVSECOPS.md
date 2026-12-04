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

No project-owned GitHub Actions workflow was found in the reconciliation pass. CI source may be added, but live migration and deployment jobs remain blocked until a disposable test environment and approved deployment configuration exist.
