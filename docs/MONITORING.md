# Mixer Monitoring

## Status

UNVERIFIED — no telemetry backend or live service has been verified.

## Metrics to collect

- API latency and error rate.
- Uptime and health/readiness status.
- Database latency and connection failures.
- Authentication failures and abuse events.
- Rate-limit violations.
- Upload failures and rejected file types.
- AI provider latency, status, tokens, and cost.
- SSE and WebSocket disconnects.
- Call join and connection success.
- Infrastructure CPU, memory, disk, and restart counts.

## Alert rules

Alerts must include severity, service and environment, threshold and evaluation window, correlation or incident identifier, owner/runbook link, and redaction-safe context.

## Prohibited telemetry

Do not collect passwords, bearer tokens, API keys, raw prompts containing secrets, or unnecessary personal content.
