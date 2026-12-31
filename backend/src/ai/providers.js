/**
 * Centralized AI provider architecture (Phase 3 · AI infrastructure).
 *
 * Provider definitions are data-driven: each provider has an OpenAI-compatible
 * (or Anthropic) chat-completions contract, env credential name, and models.
 * No secret is ever returned to a caller or written to logs.
 *
 * Token/context budgeting: requests are bounded per-model (input budget and
 * output max_tokens) before they are sent, which prevents oversized requests
 * such as the Groq gpt-oss 120b TPM/context rejection.
 */

export const PROVIDERS = {
    deepseek: {
        id: "deepseek",
        label: "DeepSeek",
        envKey: "DEEPSEEK_API_KEY",
        baseUrl: "https://api.deepseek.com/v1",
        chatPath: "/chat/completions",
        auth: "bearer",
        modelsPath: "/models",
        capabilities: { streaming: true, systemPrompt: false, usage: true, toolCalling: true, discovery: "live" },
        models: [
            // Verified against the live DeepSeek /models endpoint (2026-12-26).
            { id: "deepseek-flash", maxInputTokens: 32000, maxOutputTokens: 2048, contextWindow: 1048576 },
            { id: "deepseek-v4-pro", maxInputTokens: 32000, maxOutputTokens: 2048, contextWindow: 1048576 },
        ],
    },
    openrouter: {
        id: "openrouter",
        label: "OpenRouter",
        envKey: "OPENROUTER_API_KEY",
        baseUrl: "https://openrouter.ai/api/v1",
        chatPath: "/chat/completions",
        auth: "bearer",
        modelsPath: "/models",
        // OpenRouter's /models list is public; /key validates the credential.
        authCheckPath: "/key",
        extraHeaders: { "HTTP-Referer": "https://mixer.app", "X-Title": "Mixer" },
        capabilities: { streaming: true, systemPrompt: false, usage: true, toolCalling: true, discovery: "live" },
        models: [
            { id: "openai/gpt-4o-mini", maxInputTokens: 32000, maxOutputTokens: 2048, contextWindow: 128000 },
        ],
    },
    anthropic: {
        id: "anthropic",
        label: "Anthropic",
        envKey: "ANTHROPIC_API_KEY",
        baseUrl: "https://api.anthropic.com/v1",
        chatPath: "/messages",
        auth: "anthropic",
        modelsPath: "/models?limit=100",
        capabilities: { streaming: true, systemPrompt: true, usage: true, toolCalling: true, discovery: "live" },
        models: [
            { id: "claude-sonnet-4-20250514", maxInputTokens: 60000, maxOutputTokens: 2048, contextWindow: 200000 },
            { id: "claude-3-5-haiku-20241022", maxInputTokens: 60000, maxOutputTokens: 2048, contextWindow: 200000 },
        ],
        optionalEnvKeys: ["ANTHROPIC_WORKSPACE_ID"],
    },
    openai: {
        id: "openai",
        label: "OpenAI",
        envKey: "OPENAI_API_KEY",
        baseUrl: "https://api.openai.com/v1",
        chatPath: "/chat/completions",
        auth: "bearer",
        modelsPath: "/models",
        capabilities: { streaming: true, systemPrompt: false, usage: true, toolCalling: true, discovery: "live" },
        models: [
            { id: "gpt-4o-mini", maxInputTokens: 32000, maxOutputTokens: 2048, contextWindow: 128000 },
            { id: "gpt-4o", maxInputTokens: 32000, maxOutputTokens: 2048, contextWindow: 128000 },
        ],
    },
    groq: {
        id: "groq",
        label: "Groq",
        envKey: "GROQ_API_KEY",
        baseUrl: "https://api.groq.com/openai/v1",
        chatPath: "/chat/completions",
        auth: "bearer",
        modelsPath: "/models",
        capabilities: { streaming: true, systemPrompt: false, usage: true, toolCalling: true, discovery: "live" },
        models: [
            // gpt-oss on Groq has a tight TPM/context budget; keep input small.
            { id: "openai/gpt-oss-120b", maxInputTokens: 6000, maxOutputTokens: 1024, contextWindow: 131072 },
            { id: "openai/gpt-oss-20b", maxInputTokens: 6000, maxOutputTokens: 1024, contextWindow: 131072 },
            { id: "qwen/qwen3.8-27b", maxInputTokens: 6000, maxOutputTokens: 1024, contextWindow: 131072 },
        ],
    },
    gemini: {
        id: "gemini",
        label: "Google Gemini",
        envKey: "GEMINI_API_KEY",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        chatPath: "/openai/chat/completions",
        auth: "google-api-key",
        // The OpenAI-compatible endpoint requires Bearer auth; /models accepts x-goog-api-key.
        chatAuth: "bearer",
        modelsPath: "/models",
        capabilities: { streaming: true, systemPrompt: false, usage: true, toolCalling: true, discovery: "live" },
        models: [
            // Verified live on 2026-12-26. gemini-2.5-* is retired for new accounts.
            { id: "gemini-3.5-flash-lite", maxInputTokens: 32000, maxOutputTokens: 2048, contextWindow: 1048576 },
        ],
    },
};

/**
 * Explicit capability metadata per provider. Every engine is compatible with the
 * common interface but declares what it genuinely offers; the frontend never
 * assumes identical capabilities. `systemPrompt` is false for OpenAI-compatible
 * providers here because the normalized contract folds the system message into
 * the messages array (Anthropic uses a dedicated system field).
 */
export function getProviderCapabilities(providerId) {
    const provider = PROVIDERS[providerId];
    if (!provider) return null;
    return {
        provider: provider.id,
        label: provider.label,
        streaming: provider.capabilities?.streaming ?? false,
        systemPrompt: provider.capabilities?.systemPrompt ?? false,
        usage: provider.capabilities?.usage ?? false,
        toolCalling: provider.capabilities?.toolCalling ?? false,
        discovery: provider.capabilities?.discovery ?? "static",
    };
}

/**
 * Per-model capability profile. Static model metadata and provider capabilities
 * are merged; live verification does not change what a model can do, only whether
 * it is currently reachable. `discovery: "static"` means availability/limits
 * come from checked-in metadata, not a live provider call.
 */
export function getModelCapabilities(providerId, modelId) {
    const provider = PROVIDERS[providerId];
    const model = provider ? getModel(provider, modelId) : null;
    if (!provider || !model) return null;
    const providerCaps = getProviderCapabilities(provider.id);
    return {
        provider: provider.id,
        model: model.id,
        streaming: providerCaps?.streaming ?? false,
        systemPrompt: providerCaps?.systemPrompt ?? false,
        usage: providerCaps?.usage ?? false,
        toolCalling: providerCaps?.toolCalling ?? false,
        discovery: providerCaps?.discovery ?? "static",
        contextWindow: model.contextWindow,
        maxInputTokens: model.maxInputTokens,
        maxOutputTokens: model.maxOutputTokens,
    };
}

/** Rough token estimate: ~4 characters per token. Conservative for budgeting. */
export function estimateTokens(text) {
    if (typeof text !== "string" || text.length === 0) return 0;
    return Math.ceil(text.length / 4);
}

/**
 * Trim a chat history so its estimated input tokens stay within `maxInputTokens`.
 * Keeps the most recent messages and always preserves the latest user message.
 * Returns the trimmed message array (never mutates the input).
 */
export function budgetHistory(messages, maxInputTokens) {
    if (!Array.isArray(messages) || messages.length === 0) return [];
    // The system prompt carries the mode instructions; it must never be
    // silently dropped just because the conversation history is long.
    const systemIndex = messages.findIndex((m) => m?.role === "system");
    let systemMessage = null;
    let conversation = messages;
    if (systemIndex !== -1) {
        systemMessage = { role: "system", content: String(messages[systemIndex]?.content ?? "") };
        conversation = messages.filter((_, index) => index !== systemIndex);
        const systemCap = Math.max(1, maxInputTokens * 4);
        if (systemMessage.content.length > systemCap) {
            systemMessage = { role: "system", content: systemMessage.content.slice(0, systemCap) };
        }
    }
    let total = systemMessage ? estimateTokens(systemMessage.content) : 0;
    const kept = [];
    for (let i = conversation.length - 1; i >= 0; i -= 1) {
        const m = conversation[i];
        const cost = estimateTokens(String(m.content ?? ""));
        if (kept.length > 0 && total + cost > maxInputTokens) break;
        kept.unshift({ role: m.role, content: String(m.content ?? "") });
        total += cost;
    }
    // If even the latest message alone exceeds the budget, truncate it.
    if (kept.length === 1 && total > maxInputTokens) {
        const available = Math.max(1, maxInputTokens - (systemMessage ? estimateTokens(systemMessage.content) : 0));
        kept[0] = { role: kept[0].role, content: kept[0].content.slice(0, Math.max(1, available * 4)) };
    }
    if (systemMessage) kept.unshift(systemMessage);
    return kept;
}

export function getProvider(id) {
    return PROVIDERS[id] ?? null;
}

export function isProviderConfigured(provider, env = process.env) {
    if (!provider) return false;
    const key = env[provider.envKey];
    return typeof key === "string" && key.trim().length > 0;
}

export function getModel(provider, modelId) {
    if (!provider) return null;
    return provider.models.find((m) => m.id === modelId) ?? null;
}

/**
 * Public (no secrets) activation metadata: exactly what an operator changes to
 * enable this provider. Adding the credential and restarting the backend is the
 * only step — no code or architecture change is required.
 */
export function getProviderActivation(providerOrId) {
    const provider = typeof providerOrId === "string" ? getProvider(providerOrId) : providerOrId;
    if (!provider) return null;
    return {
        envKey: provider.envKey,
        envFile: "backend/.env",
        restartRequired: true,
        optionalEnvKeys: provider.optionalEnvKeys ?? [],
    };
}

/**
 * Actionable, secret-free next step for a provider status. Returns null when the
 * provider is healthy. Guidance never includes credential values or upstream bodies.
 */
export function remediationForProviderStatus(providerOrId, status) {
    const provider = typeof providerOrId === "string" ? getProvider(providerOrId) : providerOrId;
    if (!provider) return null;
    const envKey = provider.envKey;
    switch (status) {
        case "available":
        case "configured_unverified":
            return null;
        case "not_configured":
            return `Set ${envKey} in backend/.env and restart the backend; no code change is required.`;
        case "authentication_error": {
            const optional = (provider.optionalEnvKeys ?? []).join(", ");
            const extra = optional ? ` If the key is workspace-scoped, also set ${optional} in backend/.env.` : "";
            return `The credential in ${envKey} was rejected. Replace it with a valid key in backend/.env and restart the backend.${extra}`;
        }
        case "permission_error":
            return `The account for ${envKey} lacks permission for this endpoint. Use a key with access or adjust the account's settings at the provider.`;
        case "billing_or_quota":
            return `The account for ${envKey} reports a billing or quota restriction. Add balance or quota at the provider; the integration is already complete.`;
        case "rate_limited":
            return `The provider is rate limiting ${envKey}. Wait and retry the check, or order another configured provider in AI_FALLBACK_PROVIDERS.`;
        case "model_unavailable":
            return `The ${envKey} credential is valid but none of the registered models are available to it. Update the model list in backend/src/ai/providers.js.`;
        case "provider_error":
        case "provider_request_error":
        case "unavailable":
            return `The provider returned an error for ${envKey}. Retry the check; if it persists, verify the account status at the provider.`;
        case "timeout":
        case "network_error":
            return `The backend could not reach the provider for ${envKey}. Check network egress/DNS and retry the check.`;
        default:
            return `Re-run the provider check after verifying ${envKey} and the provider's status.`;
    }
}

/** Public (no secrets) list of configured providers/models for the UI. */
export function listConfiguredModels(env = process.env) {
    return Object.values(PROVIDERS).map((provider) => {
        const configured = isProviderConfigured(provider, env);
        const status = configured ? "configured_unverified" : "not_configured";
        return {
            provider: provider.id,
            label: provider.label,
            configured,
            status,
            envKey: provider.envKey,
            activation: getProviderActivation(provider),
            remediation: remediationForProviderStatus(provider, status),
            capabilities: getProviderCapabilities(provider.id),
            models: provider.models.map((model) => ({
                id: model.id,
                provider: provider.id,
                configured,
                availability: configured ? "unverified" : "not_configured",
                contextWindow: model.contextWindow,
                maxInputTokens: model.maxInputTokens,
                maxOutputTokens: model.maxOutputTokens,
                capabilities: getModelCapabilities(provider.id, model.id),
            })),
        };
    });
}

function classifyProviderStatus(status) {
    if (status === 401) return "authentication_error";
    if (status === 402) return "billing_or_quota";
    if (status === 403) return "permission_error";
    if (status === 429) return "rate_limited";
    if (status >= 500) return "provider_error";
    if (status >= 400) return "provider_request_error";
    return "unavailable";
}

function normalizeModelId(value) {
    return typeof value === "string" ? value.replace(/^models\//, "") : "";
}

/**
 * Verify credentials and model availability against each configured provider's
 * official model-list endpoint. Results contain no credential or upstream body.
 */
export async function checkConfiguredModels({ env = process.env, fetchImpl = fetch, timeoutMs = 8000 } = {}) {
    const results = await Promise.all(Object.values(PROVIDERS).map(async (provider) => {
        const configured = isProviderConfigured(provider, env);
        const capabilities = getProviderCapabilities(provider.id);
        const models = provider.models.map((model) => ({
            id: model.id,
            provider: provider.id,
            configured,
            availability: configured ? "unverified" : "not_configured",
            contextWindow: model.contextWindow,
            capabilities: getModelCapabilities(provider.id, model.id),
        }));
        if (!configured) {
            return { provider: provider.id, label: provider.label, configured: false, status: "not_configured", capabilities, models };
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
        const modelsEndpoint = `${provider.baseUrl}${provider.modelsPath}`;
        try {
            const headers = buildAuthHeaders(provider, env[provider.envKey], env);
            if (provider.auth === "anthropic") headers["anthropic-version"] = "2023-06-01";
            const response = await fetchImpl(modelsEndpoint, {
                method: "GET",
                headers,
                signal: controller.signal,
            });
            if (!response.ok) {
                const status = classifyProviderStatus(response.status);
                return {
                    provider: provider.id,
                    label: provider.label,
                    configured: true,
                    status,
                    httpStatus: response.status,
                    capabilities,
                    models: models.map((model) => ({ ...model, availability: status })),
                };
            }

            // Some providers expose a public model list; verify the credential too.
            if (provider.authCheckPath) {
                const checkResponse = await fetchImpl(`${provider.baseUrl}${provider.authCheckPath}`, {
                    method: "GET",
                    headers,
                    signal: controller.signal,
                });
                if (!checkResponse.ok) {
                    const status = classifyProviderStatus(checkResponse.status);
                    return {
                        provider: provider.id,
                        label: provider.label,
                        configured: true,
                        status,
                        httpStatus: checkResponse.status,
                        capabilities,
                        models: models.map((model) => ({ ...model, availability: status })),
                    };
                }
            }

            const payload = await response.json();
            const remoteModels = Array.isArray(payload?.data)
                ? payload.data
                : Array.isArray(payload?.models)
                    ? payload.models
                    : Array.isArray(payload?.results) ? payload.results : [];
            const availableIds = new Set(remoteModels.map((model) => normalizeModelId(model?.id ?? model?.name)));
            const verifiedModels = models.map((model) => ({
                ...model,
                availability: availableIds.has(normalizeModelId(model.id)) ? "available" : "model_unavailable",
            }));
            const availableCount = verifiedModels.filter((model) => model.availability === "available").length;
            return {
                provider: provider.id,
                label: provider.label,
                configured: true,
                status: availableCount > 0 ? "available" : "model_unavailable",
                httpStatus: response.status,
                capabilities,
                models: verifiedModels,
            };
        } catch (error) {
            const status = error?.name === "TimeoutError" || error?.name === "AbortError" ? "timeout" : "network_error";
            return {
                provider: provider.id,
                label: provider.label,
                configured: true,
                status,
                capabilities,
                models: models.map((model) => ({ ...model, availability: status })),
            };
        } finally {
            clearTimeout(timeout);
        }
    }));
    return results.map((result) => {
        const provider = getProvider(result.provider);
        return {
            ...result,
            envKey: provider?.envKey,
            activation: getProviderActivation(provider),
            remediation: remediationForProviderStatus(provider, result.status),
        };
    });
}

/** Build provider-specific headers from the env key (never logs the key). */
export function buildAuthHeaders(provider, apiKey, env = process.env, { chat = false } = {}) {
    if (provider.auth === "anthropic") {
        const headers = {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
        };
        // Keys not scoped to a workspace must identify the workspace explicitly.
        const workspaceId = String(env?.ANTHROPIC_WORKSPACE_ID ?? "").trim();
        if (workspaceId) headers["anthropic-workspace-id"] = workspaceId;
        return headers;
    }
    if (provider.auth === "google-api-key") {
        return {
            "Content-Type": "application/json",
            ...(provider.chatAuth === "bearer" && chat
                ? { Authorization: `Bearer ${apiKey}` }
                : { "x-goog-api-key": apiKey }),
        };
    }
    return {
        "Content-Type": "application/json",
        ...(provider.extraHeaders ?? {}),
        Authorization: `Bearer ${apiKey}`,
    };
}
