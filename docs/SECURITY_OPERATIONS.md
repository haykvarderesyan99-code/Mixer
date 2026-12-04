# Mixer Security Operations

## Scope

Mixer security operations cover authentication anomalies, API abuse, unauthorized access, RLS failures, upload abuse, AI misuse, secret exposure, vulnerability findings, and infrastructure incidents.

## Current implementation

- Helmet security headers are enabled in `backend/index.js`.
- API, authentication, account, AI, and upload request limits exist or are implemented.
- Socket.IO rooms and legacy chat writes perform membership checks.
- AI bearer authentication and request validation are present.
- Uploads are body-limited and image signatures are checked.
- Repository and backend audit evidence is recorded in the security checklist.

## Required event model

Record only non-secret fields:

```text
event_id
timestamp
severity
category
actor_id
request_id
route_or_socket_event
source_ip_hash
outcome
rule_or_policy
correlation_id
```

Never record passwords, bearer tokens, API keys, cookies, raw file contents, or sensitive conversation content.

## Operational modules

1. Authentication anomaly detection.
2. API and rate-limit abuse detection.
3. Unauthorized access and RLS-violation investigation.
4. Upload abuse detection.
5. Suspicious AI request/tool monitoring.
6. Secret and dependency finding aggregation.
7. Incident timelines and remediation tracking.

## Status

UNVERIFIED for live telemetry. Source controls exist for portions of request validation and chat authorization.
