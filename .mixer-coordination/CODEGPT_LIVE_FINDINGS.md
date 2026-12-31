# Hyperversa — Live Verification Findings & Coordination (CodeGPT → Kilo)

Date: 2026-12-26 · Reviewer/integration lead: CodeGPT · Implementer: Kilo

## 1. Live provider verification (real network calls, minimal prompts; no keys printed)

| Provider | Env key present | Auth | Model discovery (live) | Real generation | Real streaming | Status |
|---|---|---|---|---|---|---|
| **Groq** | yes | OK | OK: `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b` all respond | OK (`qwen/qwen3.8-27b` returns text; gpt-oss models need >8 max_tokens due to reasoning tokens) | OK, usage chunk returned with `stream_options.include_usage` | **LIVE-VERIFIED** |
| **Google Gemini** | yes | OK for `/models` (`x-goog-api-key`) | OK: `gemini-3.5-flash-lite` current; `gemini-2.5-flash` / `gemini-2.5-flash-lite` retired (404) | OK via `/openai/chat/completions` **only with `Authorization: Bearer`** (x-goog-api-key returns 400 "Missing or invalid Authorization header") | OK (Bearer) | **LIVE-VERIFIED after auth fix** |
| **DeepSeek** | yes | OK | OK: `deepseek-flash`, `deepseek-v4-pro` (both 1,048,576 ctx). `deepseek-chat` no longer listed | **402 insufficient_balance_error** | 402 | **AUTH+DISCOVERY OK; generation blocked by account balance (owner action)** |
| **Anthropic** | yes | **400 invalid_request_error**: key is not scoped to a workspace → requires `anthropic-workspace-id` header (both `/models` and `/messages`) | blocked | blocked | blocked | **BLOCKED — owner must use workspace-scoped key or set `ANTHROPIC_WORKSPACE_ID`** |
| **OpenRouter** | yes | **401 "User not found."** on `/key` and `/chat/completions` | `/models` is PUBLIC and returns 200 even with an invalid key → current health check wrongly reports `available` | 401 | 401 | **BLOCKED — configured key invalid (owner action); fix health check to validate key** |
| **OpenAI** | **no `OPENAI_API_KEY` in backend/.env** | — | — | — | — | **BLOCKED — credential absent (owner action)** |

### Registry corrections applied by CodeGPT (from live discovery)
- DeepSeek: `deepseek-chat` → `deepseek-flash`, `deepseek-v4-pro` (context 1048576).
- Groq: `llama-3.1-8b-instant` (retired) → `qwen/qwen3.8-27b`.
- Gemini: `gemini-2.5-flash` / `-lite` (retired) → `gemini-3.5-flash-lite` (verified). `gemini-3.5-flash` is listed but was very slow in testing — keeping only verified model.
- `ANTHROPIC_WORKSPACE_ID` optional env var added to `.env.example` and `buildAuthHeaders`.

### Defects found live
1. **Gemini chat auth wrong**: provider config sends `x-goog-api-key` to `/openai/chat/completions`; live endpoint requires `Authorization: Bearer`. `/models` requires `x-goog-api-key`. Fix: chat path uses Bearer, models path keeps x-goog-api-key.
2. **OpenRouter health check false-positive**: `/models` is public; add key validation via `GET {baseUrl}/key` before reporting `available`.
3. **Fallback default conflict**: Kilo set `buildFallbackPolicy` default to enabled=true with all providers ("owner-approved"), tests updated accordingly. Current assignment explicitly says: *"Keep fallback disabled until the owner approves its provider order and spending implications."* → default must be `false` (explicit `AI_FALLBACK_ENABLED=true` opt-in). **Needs owner confirmation if auto-fallback was truly approved.**

## 2. CodeGPT changes in flight (this session)
- `providers.js`: live model registry, Anthropic workspace header, model usage streaming flag, etc.
- `ai.service.js`: unified fallback candidate iteration, streaming usage (`stream_options.include_usage` with 400-retry), Anthropic usage parsing, `callProvider` returns usage, Gemini chat auth.
- `ai.controller.js` / `ai-conversation.service.js` (previous session): validation, persist-before-stream, etc.
- Next: tokenCount persistence, frontend usage + AI Lab mode selection, contract update.

## 3. Owner actions required
1. OpenAI: add `OPENAI_API_KEY`.
2. Anthropic: workspace-scoped key or `ANTHROPIC_WORKSPACE_ID`.
3. OpenRouter: replace invalid key (currently 401 "User not found").
4. DeepSeek: account balance (402).
5. Decide fallback default (disabled per current instruction).
