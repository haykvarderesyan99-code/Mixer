# Hyperversa AI API Contract (backend → frontend)

Source of truth: `backend/src/ai/ai.router.js`, `ai.controller.js`, `ai.service.js`, `providers.js`.
All routes are mounted at `/ai` and require a Supabase bearer JWT (`requireSupabaseUser`);
the authenticated user id is taken from the verified token, never from the body.
Base URL: `VITE_API_URL` (e.g. `http://localhost:4002`).

Rate limits (per authenticated user, per minute): `/ai/generate`, `/ai/chat`, `/ai/stream` = 20;
`/ai/models/check` = 5 (live upstream checks are more expensive).

---

## 1. GET /ai/models — safe configuration (no live checks)

Returns configured providers and their static model metadata. Never returns keys or upstream bodies.
`status` distinguishes configuration from verified availability. With only env set, a provider is
`configured_unverified`; only a `/ai/models/check` call can report `available`.

Response `200`:

```json
{
  "providers": [
    {
      "provider": "deepseek",
      "label": "DeepSeek",
      "configured": true,
      "status": "configured_unverified",
      "capabilities": {
        "provider": "deepseek", "label": "DeepSeek",
        "streaming": true, "systemPrompt": false, "usage": true,
        "toolCalling": true, "discovery": "live"
      },
      "models": [
        {
          "id": "deepseek-flash", "provider": "deepseek", "configured": true,
          "availability": "unverified", "contextWindow": 1048576,
          "maxInputTokens": 32000, "maxOutputTokens": 2048,
          "capabilities": {
            "provider": "deepseek", "label": "DeepSeek", "model": "deepseek-flash",
            "streaming": true, "systemPrompt": false, "usage": true,
            "toolCalling": true, "discovery": "live",
            "contextWindow": 1048576, "maxInputTokens": 32000, "maxOutputTokens": 2048
          }
        }
      ]
    },
    {
      "provider": "openrouter",
      "label": "OpenRouter",
      "configured": false,
      "status": "not_configured",
      "capabilities": { "provider": "openrouter", "label": "OpenRouter",
        "streaming": true, "systemPrompt": false, "usage": true,
        "toolCalling": true, "discovery": "live" },
      "models": [
        { "id": "openai/gpt-4o-mini", "provider": "openrouter", "configured": false,
          "availability": "not_configured", "contextWindow": 128000,
          "maxInputTokens": 32000, "maxOutputTokens": 2048, "capabilities": { /* same shape as above */ } }
      ]
    }
  ]
}
```

Model-level `capabilities` inherit the provider's capability profile (e.g. Anthropic
`systemPrompt: true`, `toolCalling: true`, `discovery: "live"`) plus the model's
token budgets — the same shape returned by `getModelCapabilities`.

`status` values: `not_configured`, `configured_unverified`, `available`,
`authentication_error`, `permission_error`, `billing_or_quota`, `rate_limited`,
`model_unavailable`, `network_error`, `timeout`.
Per-model `availability`: `not_configured`, `unverified`, `available`,
`model_unavailable`; when a provider-level check fails, each model's
`availability` mirrors that failure status (`authentication_error`,
`rate_limited`, `network_error`, `timeout`, …).

---

## 2. GET /ai/models/check — bounded live checks (rate limited 5/min)

Performs a real, bounded provider check (default 8s per provider timeout, no paid inference).
Does not expose raw upstream errors or credentials. Same shape as `/ai/models` but `status`
reflects the last check result (`available`, `authentication_error`, `billing_or_quota`,
`rate_limited`, `network_error`, `timeout`, `model_unavailable`, …).

Provider-specific check behavior (live-verified 2026-12-26):
- OpenAI-compatible providers: `GET {baseUrl}/models` with the provider credential.
- OpenRouter: `/models` is public, so the credential is additionally validated via
  `GET {baseUrl}/key`; an invalid key reports `authentication_error`.
- Anthropic: `GET /v1/models` (adds `anthropic-workspace-id` when `ANTHROPIC_WORKSPACE_ID` is set).
- Gemini: `GET /v1beta/models` with `x-goog-api-key`; chat requests use `Authorization: Bearer`.

Response `200`: `{ "providers": [ /* same shape as /ai/models, with fresh status */ ] }`.

Errors: `429` when the per-user check limit is exceeded (body `{ message }`).
A provider that is not configured is returned as `not_configured` without an upstream call.

---

## 3. POST /ai/generate and POST /ai/chat — non-streaming generation

Request body (validated by `ai.validation.js`):

```json
{ "prompt": "Hello", "mode": "chat", "tone": "professional",
  "provider": "deepseek", "model": "deepseek-flash" }
```

- `prompt`: required when `messages` absent (string, bounded length).
- `messages`: optional array of `{ role: "user"|"assistant", content }` (max 20 entries, 4,000 chars each;
  the last message must be from the user). A `system` role is rejected by validation; the backend
  builds the mode system prompt itself.
- `mode`: `chat` | `caption` | `rewrite` | `summarize` (default `chat`).
- `tone`: optional (used by `rewrite`).
- `provider` / `model`: optional pair. If both are omitted (or blank), the backend uses the first
  configured provider and its first model. If `provider` is given, `model` is required and both
  must exist in the registry (400 otherwise). A `model` supplied without a `provider` is ignored.
- `conversationId` is accepted by streaming (see §5) but not required here.

Response `200`:

```json
{
  "source": "deepseek",
  "model": "deepseek-flash",
  "content": "Hello! How can I help?",
  "mode": "chat",
  "usage": { "estimatedInputTokens": 12, "prompt_tokens": 11, "completion_tokens": 6, "total_tokens": 17 },
  "timestamp": "2026-12-26T12:40:00.000Z"
}
```

`usage` always contains `estimatedInputTokens`; provider-reported token counts are merged in when
available (`prompt_tokens`/`completion_tokens`/`total_tokens` or `input_tokens`/`output_tokens`).

When fallback occurred, the response adds:

```json
"fallback": {
  "used": true,
  "originalProvider": "deepseek",
  "originalModel": "deepseek-flash",
  "originalStatus": 503,
  "originalCode": "provider_error",
  "actualProvider": "openai",
  "actualModel": "gpt-4o-mini"
}
```

(`source`/`model` then reflect the provider/model actually used.)

Errors (never expose upstream bodies, keys, or prompts):

- `400` `{ "message": "<validation error>" }`
- `402` `{ "message": "The AI provider reports a billing or quota restriction.", "code": "billing_or_quota" }`
- `429` `{ "message": "The AI provider is rate limited. Please try again shortly.", "code": "rate_limited" }`
  or `{ "message": "The request is too large for the selected model.", "code": "context_too_large" }`
- `502` `{ "message": "The configured AI provider rejected its server credential or account access.", "code": "provider_auth_error" }`
- `503` `{ "message": "The AI service is temporarily unavailable. Please try again shortly.", "code": "provider_unavailable" }` or a specific code (`context_too_large`, `model_unavailable`, `not_configured`, …)

Fallback is **ENABLED by default** (owner-approved 2026-12-26). Disable with
`AI_FALLBACK_ENABLED=false`. The user's selected provider is always tried first;
`AI_FALLBACK_PROVIDERS` sets the explicit ordered candidate list (default order:
`groq, gemini, openai, deepseek, openrouter, anthropic`; candidates without a
configured key are skipped). `AI_FALLBACK_MAX_ATTEMPTS` bounds total attempts per
request (default 3, clamped 1–6). `AI_FALLBACK_RETRYABLE_CODES` defaults to
`network,timeout,provider_error`. It only triggers on retryable codes, never after
partial output, never for auth/request-validation/billing/quota/rate-limit/
context-too-large codes (even if listed), and never exceeds the configured
candidate list or attempt bound. Streaming and non-streaming paths share the same
policy and the same ordered candidate list.

Cost note: automatic fallback can issue additional billable provider requests.
Attempts are bounded (≤ maxAttempts per request) and only occur before any output
is emitted. Set `AI_FALLBACK_ENABLED=false` to eliminate fallback spend.

---

## 4. POST /ai/stream — streaming (Server-Sent Events)

Same request body as `/ai/generate` plus optional `conversationId`.

Response `200`, `Content-Type: text/event-stream`. Events (each `data:` is JSON):

```
data: {"delta":"Hel"}
data: {"delta":"lo"}
data: {"done":true,"source":"deepseek","model":"deepseek-flash","usage":null,"fallback":null}
```

- `delta`: a text chunk from the provider (or, for providers without SSE content, a single
  non-streaming result delivered as one `delta`).
- `done`: terminal success with the provider/model actually used and accumulated `usage` (or null).
  OpenAI-compatible streams request `stream_options: { include_usage: true }` (retried once without
  it if a provider rejects the option); Anthropic usage is merged from `message_start`/`message_delta`.
  `fallback` is `null` when the selected provider answered, otherwise:
  `{ "used": true, "originalProvider", "originalModel", "actualProvider", "actualModel" }`.
- `error`: terminal failure `{ "error": "<safe message>", "code": "<code|provider_unavailable>" }`.

On client disconnect or abort (including the 30s server timeout), the stream stops and any
assistant text produced so far is persisted as a partial message (if a `conversationId` was given).
The user message is persisted before streaming begins, so a failed/abandoned stream never leaves
an empty conversation.

Never reports a response as streamed when it came from a non-streaming request: the `done` event
is only sent after `streamGenerate` completes; if the provider yielded no content over SSE the
service transparently falls back to a non-streaming call (still one `done`, not a false stream).

Cancellation: client `AbortController` (fetch signal) aborts upstream; the server also aborts on
response `close` and after 30s. Duplicates are not emitted — the final `done`/`error` is sent once.

---

## 5. Conversations — /ai/conversations (SQLite/Sequelize; see persistence note)

All ownership-checked against `req.user.id`. `limit` clamped 1–100, `offset` >= 0.

- `GET /ai/conversations?limit=30&offset=0` → `200 { conversations: [...], total, limit, offset }`
  (list rows carry `id`, `title`, `mode`, `model`, `provider`, `createdAt`, `updatedAt`)
- `POST /ai/conversations` `{ "mode"?, "model"?, "provider"?, "title"? }` → `201 { conversation }`;
  `400` for an invalid mode or an invalid/incomplete `provider`+`model` pair (blank values are
  stored as `null` = automatic selection)
- `GET /ai/conversations/:id` → `200 { conversation, messages: [...] }` or `404`
  (the detail conversation includes `userId`; messages carry `id`, `conversationId`, `role`,
  `content`, `tokenCount`, `createdAt`). `tokenCount` is an estimated user token count and the
  provider-reported (or estimated) assistant token count.
- `DELETE /ai/conversations/:id` → `200 { deleted: true }` or `404`

Cross-user access returns `404` (not `403`) to avoid leaking existence. Regenerating a reply
re-sends the same latest user message; the backend skips a duplicate user row and appends the new
assistant message.

Persistence note: conversations are stored in the backend SQLite/Sequelize tables
(`AIConversation`/`AIConversationMessage`), not Supabase. The `0004_ai_conversations.sql`
Supabase tables are not used by the backend; no migration was performed pending the
architecture decision (CodeGPT).

---

## 6. Loading / error semantics (frontend)

- `GET /ai/models` → render provider/model list; `status: not_configured` hides or disables;
  `configured_unverified` shows "available after check"; do not show "live" until `/ai/models/check`.
- `POST /ai/stream` → show a streaming indicator that clears on `done`/`error`; on `error` show
  the safe message and code; on disconnect, keep any partial text and mark the message partial.
- Fallback: the streaming `done` event carries `fallback`; when non-null, the UI indicates the reply
  came from a different provider/model than requested and never hides the original provider in diagnostics.
- Provider/model display: render `source` and `model` from the backend response (and message
  `provider`/`model` after completion); never display a client-assumed provider as if it answered.
- Usage: the UI may show the `usage` total from `done` and each message's persisted `tokenCount`
  (reopened conversations show the stored per-message token counts).
- Do not send API keys or tokens in request bodies; auth is the Supabase bearer header.
