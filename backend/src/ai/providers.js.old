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
        models: [
            { id: "deepseek-chat", maxInputTokens: 32000, maxOutputTokens: 2048, contextWindow: 64000 },
            { id: "deepseek-reasoner", maxInputTokens: 32000, maxOutputTokens: 2048, contextWindow: 64000 },
        ],
    },
    anthropic: {
        id: "anthropic",
        label: "Anthropic",
        envKey: "ANTHROPIC_API_KEY",
        baseUrl: "https://api.anthropic.com/v1",
        chatPath: "/messages",
        auth: "anthropic",
        models: [
            { id: "claude-sonnet-4-20250514", maxInputTokens: 60000, maxOutputTokens: 2048, contextWindow: 200000 },
            { id: "claude-3-5-haiku-20241022", maxInputTokens: 60000, maxOutputTokens: 2048, contextWindow: 200000 },
        ],
    },
    openai: {
        id: "openai",
        label: "OpenAI",
        envKey: "OPENAI_API_KEY",
        baseUrl: "https://api.openai.com/v1",
        chatPath: "/chat/completions",
        auth: "bearer",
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
        models: [
            // gpt-oss on Groq has a tight TPM/context budget; keep input small.
            { id: "openai/gpt-oss-120b", maxInputTokens: 6000, maxOutputTokens: 1024, contextWindow: 131072 },
            { id: "openai/gpt-oss-20b", maxInputTokens: 6000, maxOutputTokens: 1024, contextWindow: 131072 },
            { id: "llama-3.1-8b-instant", maxInputTokens: 6000, maxOutputTokens: 1024, contextWindow: 131072 },
        ],
    },
    gemini: {
        id: "gemini",
        label: "Google Gemini",
        envKey: "GEMINI_API_KEY",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        chatPath: "/openai/chat/completions",
        auth: "bearer",
        models: [
            { id: "gemini-2.5-flash", maxInputTokens: 32000, maxOutputTokens: 2048, contextWindow: 1048576 },
        ],
    },
};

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
    let total = 0;
    const kept = [];
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const m = messages[i];
        const cost = estimateTokens(String(m.content ?? ""));
        if (kept.length > 0 && total + cost > maxInputTokens) break;
        kept.unshift({ role: m.role, content: String(m.content ?? "") });
        total += cost;
    }
    // If even the last message alone exceeds the budget, truncate it.
    if (kept.length === 1 && kept[0].role === "user" && total > maxInputTokens) {
        const chars = Math.max(1, maxInputTokens * 4);
        kept[0] = { role: "user", content: kept[0].content.slice(0, chars) };
    }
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

/** Public (no secrets) list of configured providers/models for the UI. */
export function listConfiguredModels(env = process.env) {
    const out = [];
    for (const provider of Object.values(PROVIDERS)) {
        const configured = isProviderConfigured(provider, env);
        out.push({
            provider: provider.id,
            label: provider.label,
            configured,
            models: provider.models.map((m) => ({
                id: m.id,
                provider: provider.id,
                configured,
                contextWindow: m.contextWindow,
            })),
        });
    }
    return out;
}

/** Build provider-specific headers from the env key (never logs the key). */
export function buildAuthHeaders(provider, apiKey) {
    if (provider.auth === "anthropic") {
        return {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
        };
    }
    return {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
    };
}
