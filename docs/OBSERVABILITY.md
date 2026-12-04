# Mixer Observability

## Design

Use structured application logs, OpenTelemetry traces/metrics, and a Prometheus-compatible metrics layer where deployed. Sentry or an equivalent service may be used for error aggregation.

## Trace boundaries

- HTTP request/response.
- Supabase token verification.
- Database queries.
- AI provider calls.
- Upload processing.
- Socket.IO room authorization.
- WebRTC signaling and call lifecycle.

## Candidate components

- OpenTelemetry SDK and exporters.
- Prometheus-compatible metrics.
- Grafana dashboards.
- Sentry or equivalent error monitor.

## Activation rule

Creating configuration or dashboard source is not proof that monitoring is active. Activation requires a live health check, verified exporter, test event, alert delivery, and rollback procedure.
