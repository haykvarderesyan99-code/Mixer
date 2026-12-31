# Hyperversa — Architecture & Independent Review

**Reviewer:** Architecture & Independent Review Lead (CodeGPT)
**Implementer:** Kilo (primary backend) · Cline unavailable (usage limit)
**Date:** 2026-12-26 18:31
**Scope:** Kilo's latest Hyperversa AI changes, six-provider integration, streaming, persistence, model selection, fallback, API contract, frontend integration.
**Mode:** read + targeted fixes. No commits, no schema changes, no migrations, no credentials touched.

---

## 1. Kilo changes reviewed and accepted

- `streamGenerate` now returns `fallback` metadata (`used`, `originalProvider`, `originalModel`,
  `actualProvider`, `actualModel`) when a bounded fallback provider answered, and `null` otherwise.
- `POST /ai/stream` `done` event carries `source`, `model`, `usage`, `fallback`.
- `AIAssistantPanel` surfaces a fallback indicator and clears it on each new send.
- `docs/AI_API_CONTRACT.md` authored (route/response/SSE contract, persistence note).
- AI test suite extended; all green after review.

## 2. Defects found and resolution

| ID | Severity | Area | Defect (evidence) | Resolution |
|----|----------|-------------------|------------|
| R-1 | High | `ai.validation.js` | Validation only ran when **both** `provider` and `model` were present. Frontend sent `provider` without `model` ("pin provider, omit model"), so validation silently dropped the selection and the request routed to the first configured provider — UI showed one engine, backend used another. | Reviewer fixed: `resolveProviderSelection()` — a provider requires an explicit registered model; model-without-provider stays ignored. Frontend now auto-selects the provider's first verified model and guards `provider && !model`. |
| R-2 | High | `ai.service.js` | `streamGenerate` used a hardcoded retryable set and ignored `AI_FALLBACK_RETRYABLE_CODES`; `generate()` allowed rate-limit/context codes to fall back if an operator listed them, contradicting the policy doc. | Reviewer fixed: shared `resolveRetryableCodes()`; never-retryable set (`provider_auth_error`, `billing_or_quota`, `rate_limited`, `context_too_large`, `aborted`, `not_configured`, `invalid_response`) is always excluded. Both stream and non-stream paths use it. |
| R-3 | Medium | `ai.controller.js` / `ai-conversation.service.js` | `POST /ai/conversations` accepted unvalidated `provider`/`model`; frontend stored `""` for automatic selection. | Reviewer fixed: controller validates the pair against the registry (400 on invalid/incomplete), blank values normalize to `null`. Frontend omits empty provider/model. |
| R-4 | Medium | `ai.controller.js` / `ai-conversation.service.js` | Comment and contract said the user message is persisted **before** streaming, but it was appended after streaming finished (crash mid-stream lost the prompt); regenerate re-appended the same user message. | Reviewer fixed: `persistUserMessage()` runs before `streamGenerate`; `persistAssistantMessage()` runs after success/abort/error; `findLastUserMessage()` skips duplicate user rows on regenerate. |
| R-5 | Medium | `providers.js` | Model-level `capabilities` were hardcoded (`systemPrompt:false`, `toolCalling:false`, `discovery:"static"`) — wrong for Anthropic (`systemPrompt:true`) and inconsistent with `getModelCapabilities()`. | Reviewer fixed: both `listConfiguredModels` and `checkConfiguredModels` use `getModelCapabilities(provider.id, model.id)`. |
| R-6 | Medium | `providers.js` | `budgetHistory` trimmed from the end and could silently drop the leading system prompt (mode instructions) in long conversations. | Reviewer fixed: system prompt is always preserved (and capped), conversation messages are budgeted around it. |
| R-7 | Low | `ai.controller.js` | `context_too_large` was rewritten to the generic "temporarily unavailable" message. | Reviewer fixed: shared `safeAIMessage()` maps each safe code to its message (used by generate and stream). |
| R-8 | Low | `docs/AI_API_CONTRACT.md` | Contract drift: listed `system` as a valid message role (validation rejects it); `availability` subset; `done` event lacked `fallback`; conversation/message field lists inaccurate; 429 context-too-large; blank provider/model. | Reviewer updated the contract to match verified behavior. |
| R-9 | Low | `frontend/src/api.ts` | `AiProviderInfo`, `AiProviderModel`, `AiConversation`, `AiStreamEvent` types out of date vs contract. | Reviewer aligned types (`status`, `capabilities`, `fallback`, `usage`, `code`, `userId`). |

## 3. Files changed by reviewer (coordination note)

Backend (Kilo-owned, changed after Kilo went idle at 18:22; Kilo should pull/merge before further edits):
- `backend/src/ai/ai.validation.js`
- `backend/src/ai/ai.service.js`
- `backend/src/ai/providers.js`
- `backend/src/ai/ai.controller.js`
- `backend/src/ai/ai-conversation.service.js`
- `backend/test/aiValidation.test.js`, `aiProviders.test.js`, `aiService.test.js`, `aiConversations.test.js`

Frontend / docs:
- `frontend/src/components/AIAssistantPanel.tsx`
- `frontend/src/api.ts`
- `docs/AI_API_CONTRACT.md`
- `.mixer-coordination/REVIEW_ARCHITECT.md` (this file)

## 4. Verification (actual results)

| Check | Result |
|-------|--------|
| AI unit/integration (`aiProviders`, `aiService`, `aiValidation`, `aiConversations`) | **54/54 pass**, 0 fail |
| Full backend suite (`node --test test/*.test.js`) | **147 tests — 145 pass, 0 fail, 2 skipped** (opt-in socket transport) |
| Frontend `tsc --noEmit` | exit 0 |
| Frontend `npm run lint` | exit 0 |
| Frontend `npm run build` | exit 0 |
| `git diff --check` | clean |

Live provider calls remain **unverified** (no provider keys); all provider tests use mock fetch.

## 5. Remaining work for Kilo

**P2 — streaming usage accounting**
- `_streamOnce` never requests OpenAI-compatible streaming usage (`stream_options: { include_usage: true }`),
  and Anthropic's `message_start.message.usage` is not parsed. Add this carefully and only if a
  provider does not reject the option (treat a 400 mentioning stream_options as a retry without it),
  then record `input_tokens`/`output_tokens`/`total_tokens` on the persisted assistant message
  (`tokenCount`) or `ai_usage` once the persistence decision is approved.

**P2 — `generate()` fallback candidate iteration**
- `generate()` falls back to only the first configured candidate; `streamGenerate()` iterates the
  bounded candidate list. Align `generate()` to iterate the same ordered list.

**P3 — cleanup**
- Remove stale duplicate files once owner approves: `backend/src/ai/providers.js.bak`,
  `providers.js.old` (unreferenced; differ from live registry).

**Blocked pending owner decisions (do not implement yet)**
- Canonical conversation persistence (recommend Supabase Postgres + UUID ownership; staged plan
  in the architecture decision document). Until approved, keep SQLite/Sequelize tables as-is.
- Do not add migrations, change schemas, or move data.
- Live provider verification requires owner-approved staging keys.

## 6. Owner decisions still open

1. Canonical conversation store (Supabase vs SQLite) and approval of any additive migrations.
2. Expose verified Supabase access token to server handlers (needed for user-scoped Supabase REST)
   vs service-role key.
3. `ai_usage` write authority (server-side only recommended).
4. Media storage (Supabase Storage recommended; shared-attachment access policy).
5. Disk cleanup approvals (see storage decision document).
