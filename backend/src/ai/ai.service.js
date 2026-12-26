import {
    PROVIDERS,
    getProvider,
    getModel,
    isProviderConfigured,
    buildAuthHeaders,
    budgetHistory,
    estimateTokens,
} from "./providers.js";

const modePrompts = {
    chat: "You are Mixer AI, a helpful, intelligent assistant for the Mixer social platform. Be concise, friendly, and helpful.",
    caption: "You are a creative social media caption writer for Mixer. Generate engaging, trendy captions with hashtags. Keep them punchy and under 150 characters unless requested otherwise.",
    rewrite: "You are an expert tone rewriter for Mixer. Rewrite the user's text into the requested tone (professional, casual, funny, inspirational, or formal) while preserving the core message.",
    summarize: "You are a concise content summarizer. Provide clear summaries with bullet points where appropriate.",
};

const DEFAULT_RETRYABLE_CODES = ["network", "timeout", "provider_error"];

// Codes that must never trigger a fallback even if an operator lists them in
// AI_FALLBACK_RETRYABLE_CODES: the request may already have been processed
// (rate limit, billing), was rejected (auth), or would fail identically
// (context size / invalid response).
const NEVER_RETRYABLE_CODES = new Set([
    "aborted",
    "not_configured",
    "provider_auth_error",
    "provider_request_error",
    "billing_or_quota",
    "rate_limited",
    "context_too_large",
    "invalid_response",
]);

function resolveRetryableCodes(policy) {
    const configured = Array.isArray(policy?.retryableCodes) && policy.retryableCodes.length > 0
        ? policy.retryableCodes
        : DEFAULT_RETRYABLE_CODES;
    return new Set(configured.filter((code) => typeof code === "string" && !NEVER_RETRYABLE_CODES.has(code)));
}

/** Explicit default fallback order (owner-approved automatic fallback, 2026-12-26). */
export const DEFAULT_FALLBACK_ORDER = ["groq", "gemini", "openai", "deepseek", "openrouter", "anthropic"];
export const DEFAULT_MAX_ATTEMPTS = 3;

/**
 * Build the production fallback policy from environment variables.
 *
 * Automatic fallback is ENABLED by default (owner-approved 2026-12-26) and can
 * be disabled with `AI_FALLBACK_ENABLED=false`. The user's selected provider is
 * always tried first; `AI_FALLBACK_PROVIDERS` sets the explicit ordered list of
 * fallback candidates (defaults to DEFAULT_FALLBACK_ORDER). `AI_FALLBACK_MAX_ATTEMPTS`
 * bounds total attempts per request (default 3, clamped 1-6).
 *
 * Cost note: every fallback attempt is an additional provider request that may
 * be billable. Attempts are bounded, and fallback only happens before any
 * output is emitted, for transient retryable failures. Authentication,
 * permission, billing/quota, rate-limit, context-too-large and cancellation
 * codes are never retried, even if listed.
 */
export function buildFallbackPolicy(env = process.env) {
    const enabled = String(env.AI_FALLBACK_ENABLED ?? "true").trim().toLowerCase() === "true";
    const configuredOrder = String(env.AI_FALLBACK_PROVIDERS ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id.length > 0);
    const providerIds = configuredOrder.length > 0 ? configuredOrder : [...DEFAULT_FALLBACK_ORDER];
    const requestedAttempts = Number.parseInt(String(env.AI_FALLBACK_MAX_ATTEMPTS ?? ""), 10);
    const maxAttempts = Number.isFinite(requestedAttempts)
        ? Math.min(Math.max(requestedAttempts, 1), 6)
        : DEFAULT_MAX_ATTEMPTS;
    const retryableCodes = String(env.AI_FALLBACK_RETRYABLE_CODES ?? "")
        .split(",")
        .map((code) => code.trim())
        .filter((code) => code.length > 0);
    return {
        enabled,
        providerIds,
        maxAttempts,
        retryableCodes: retryableCodes.length > 0 ? retryableCodes : [...DEFAULT_RETRYABLE_CODES],
    };
}

/**
 * Multi-provider AI service (Phase 3 · AI infrastructure).
 *
 * - Resolves the requested provider/model (validated against the registry).
 * - Bounds input via per-model context budgeting so oversized requests (e.g.
 *   Groq gpt-oss 120b TPM/context rejections) are prevented before sending.
 * - Normalizes provider errors; never logs or returns secrets.
 * - Optional fallback to another configured provider when the primary fails.
 */
export class AIService {
    constructor({
        fetchImpl = fetch,
        env = process.env,
        fallbackPolicy = buildFallbackPolicy(env),
    } = {}) {
        this.fetch = fetchImpl;
        this.env = env;
        this.fallbackPolicy = fallbackPolicy;
    }

    resolveTarget({ provider, model } = {}) {
        const requestedProvider = provider ? getProvider(provider) : null;
        if (provider && !requestedProvider) return { error: "Unknown AI provider.", status: 400 };
        if (requestedProvider) {
            if (!model) return { error: "A model is required for the selected provider.", status: 400 };
            const m = getModel(requestedProvider, model);
            if (!m) return { error: "Unknown model for provider.", status: 400 };
            return { provider: requestedProvider, model: m };
        }
        // Backward-compatible default: prefer DeepSeek, else first configured.
        const configured = Object.values(PROVIDERS).find((p) => isProviderConfigured(p, this.env));
        if (!configured) return { error: "AI provider is not configured.", status: 503 };
        return { provider: configured, model: configured.models[0] };
    }

    /**
     * Bounded, ordered fallback candidates from the policy. Shared by the
     * streaming and non-streaming paths so both follow the same policy.
     */
    fallbackAttempts(primary, policy) {
        const attempts = [];
        if (policy?.enabled !== true || !Array.isArray(policy.providerIds)) return attempts;
        const maxAttempts = Number.isInteger(policy?.maxAttempts)
            ? Math.min(Math.max(policy.maxAttempts, 1), 6)
            : DEFAULT_MAX_ATTEMPTS;
        const maxFallbacks = Math.max(0, maxAttempts - 1);
        for (const candidateId of policy.providerIds) {
            if (attempts.length >= maxFallbacks) break;
            const candidate = getProvider(candidateId);
            if (!candidate || candidate.id === primary.id) continue;
            if (!isProviderConfigured(candidate, this.env)) continue;
            const candidateModel = candidate.models[0];
            if (!candidateModel) continue;
            if (attempts.some((attempt) => attempt.provider.id === candidate.id)) continue;
            attempts.push({ provider: candidate, model: candidateModel });
        }
        return attempts;
    }

    buildMessages({ prompt, messages, mode, tone }) {
        const systemPrompt = modePrompts[mode] ?? modePrompts.chat;
        const out = [{
            role: "system",
            content: mode === "rewrite" ? `${systemPrompt} Tone: ${tone}` : systemPrompt,
        }];
        if (messages?.length) out.push(...messages);
        else if (prompt) out.push({ role: "user", content: prompt });
        return out;
    }

    async callProvider(provider, model, history, { maxOutputTokens, signal } = {}) {
        const requestSignal = signal
            ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
            : AbortSignal.timeout(20000);
        const apiKey = this.env[provider.envKey];
        const url = `${provider.baseUrl}${provider.chatPath}`;
        const headers = buildAuthHeaders(provider, apiKey, this.env, { chat: true });

        let body;
        if (provider.auth === "anthropic") {
            body = {
                model: model.id,
                max_tokens: maxOutputTokens,
                system: history.find((m) => m.role === "system")?.content,
                messages: history.filter((m) => m.role !== "system").map((m) => ({ role: m.role, content: m.content })),
            };
        } else if (provider.id === "gemini") {
            body = {
                model: model.id,
                messages: history,
                max_tokens: maxOutputTokens,
                temperature: 0.7,
            };
        } else {
            body = {
                model: model.id,
                messages: history,
                max_tokens: maxOutputTokens,
                temperature: 0.7,
                stream: false,
            };
        }

        let response;
        try {
            response = await this.fetch(url, {
                method: "POST",
                headers,
                body: JSON.stringify(body),
                signal: requestSignal,
            });
        } catch (error) {
            if (requestSignal.aborted && signal?.aborted) {
                const cancelled = new Error("AI generation was cancelled.");
                cancelled.name = "AbortError";
                cancelled.code = "aborted";
                throw cancelled;
            }
            const err = new Error("AI provider request failed.");
            err.status = 503;
            err.code = error?.name === "TimeoutError" ? "timeout" : "network";
            throw err;
        }

        if (!response.ok) {
            const err = new Error("AI provider returned an unsuccessful response.");
            if (response.status === 413) err.code = "context_too_large";
            else if (response.status === 429) err.code = "rate_limited";
            else if (response.status === 401 || response.status === 403) err.code = "provider_auth_error";
            else if (response.status === 402) err.code = "billing_or_quota";
            else if (response.status === 400 || response.status === 404 || response.status === 422) err.code = "provider_request_error";
            else err.code = "provider_error";
            err.status = response.status === 429 || response.status === 413
                ? 429
                : response.status === 401 || response.status === 403 ? 502 : response.status === 402 ? 402 : 503;
            err.providerStatus = response.status;
            throw err;
        }

        const data = await response.json().catch(() => null);
        const reply = provider.auth === "anthropic"
            ? data?.content?.find?.((c) => c.type === "text")?.text
            : data?.choices?.[0]?.message?.content ?? data?.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("");
        if (typeof reply !== "string" || !reply.trim()) {
            const err = new Error("AI provider returned an invalid response.");
            err.status = 503;
            err.code = "invalid_response";
            throw err;
        }
        return { content: reply, usage: data?.usage && typeof data.usage === "object" ? data.usage : null };
    }

    /**
     * Stream a reply from the resolved provider. Invokes `onChunk(text)` for
     * each text delta and returns usage metadata when the provider reports it.
     *
     * Provider fallback is bounded and deterministic: the user-selected provider
     * is attempted first, then fallback candidates from the policy in order.
     * Fallback only occurs when the selected provider fails BEFORE emitting any
     * chunk and the failure is retryable (network/timeout/5xx). Once partial
     * output has been emitted, no fallback occurs — the client receives the
     * coherent partial response plus an error rather than a silent swap. Auth
     * (401/403), billing (402), rate (429) and context (413) failures never
     * trigger fallback. Server-side keys only; never exposes credentials.
     */
    async streamGenerate({ prompt, messages, mode = "chat", tone, provider, model, onChunk, signal } = {}) {
        if (signal?.aborted) throw this._abortError();
        const requestSignal = signal
            ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
            : AbortSignal.timeout(30000);
        const throwIfAborted = () => {
            if (requestSignal.aborted) throw this._abortError();
        };
        throwIfAborted();

        const target = this.resolveTarget({ provider, model });
        if (target.error) {
            const err = new Error(target.error);
            err.status = target.status;
            throw err;
        }
        const { provider: primary, model: primaryModel } = target;
        if (!isProviderConfigured(primary, this.env)) {
            const err = new Error("AI provider is not configured.");
            err.status = 503;
            err.code = "not_configured";
            throw err;
        }

        const full = this.buildMessages({ prompt, messages, mode, tone });
        const history = budgetHistory(full, primaryModel.maxInputTokens);

        const policy = this.fallbackPolicy ?? {};
        const retryableCodes = resolveRetryableCodes(policy);
        const attempts = [
            { provider: primary, model: primaryModel },
            ...this.fallbackAttempts(primary, policy),
        ];

        const safeOnChunk = (text) => {
            throwIfAborted();
            if (typeof onChunk === "function") onChunk(text);
        };

        let lastError = null;
        let fallback = null;
        for (let index = 0; index < attempts.length; index += 1) {
            const attempt = attempts[index];
            try {
                const result = await this._streamOnce(attempt.provider, attempt.model, history, mode, {
                    onChunk: safeOnChunk,
                    signal: requestSignal,
                });
                if (index > 0) {
                    fallback = {
                        used: true,
                        originalProvider: primary.id,
                        originalModel: primaryModel.id,
                        actualProvider: attempt.provider.id,
                        actualModel: attempt.model.id,
                    };
                }
                return { ...result, fallback };
            } catch (error) {
                lastError = error;
                const emitted = error.sentChunks === true;
                const retryable = retryableCodes.has(error.code);
                const isLast = index === attempts.length - 1;
                if (isLast || emitted || !retryable) throw error;
                // No partial output and retryable failure -> try the next bounded provider.
            }
        }
        throw lastError;
    }

    _abortError() {
        const error = new Error("AI generation was cancelled.");
        error.name = "AbortError";
        error.code = "aborted";
        return error;
    }

    /**
     * Single-provider streaming attempt. Reads the SSE body into text deltas,
     * accumulates usage when reported, and (for non-gemini providers that emit
     * no text) falls back to a non-streaming call. Sets `error.sentChunks` so
     * the caller can decide whether a fallback would duplicate or discard
     * partial output already delivered to the client.
     */
    async _streamOnce(provider, model, history, mode, { onChunk, signal }) {
        const apiKey = this.env[provider.envKey];
        const url = `${provider.baseUrl}${provider.chatPath}`;
        const headers = buildAuthHeaders(provider, apiKey, this.env, { chat: true });
        const body = provider.auth === "anthropic"
            ? {
                model: model.id,
                max_tokens: model.maxOutputTokens,
                stream: true,
                system: history.find((h) => h.role === "system")?.content,
                messages: history.filter((h) => h.role !== "system").map((h) => ({ role: h.role, content: h.content })),
            }
            : {
                model: model.id,
                messages: history,
                max_tokens: model.maxOutputTokens,
                temperature: 0.7,
                stream: true,
            };
        // Ask OpenAI-compatible providers for a usage chunk; some reject the
        // option, so retry once without it (a 400 means nothing was generated).
        const usageStreaming = provider.auth !== "anthropic";
        if (usageStreaming) body.stream_options = { include_usage: true };

        let response;
        try {
            response = await this.fetch(url, {
                method: "POST", headers, body: JSON.stringify(body), signal,
            });
            if (response.status === 400 && usageStreaming) {
                delete body.stream_options;
                response = await this.fetch(url, {
                    method: "POST", headers, body: JSON.stringify(body), signal,
                });
            }
        } catch (error) {
            if (signal.aborted) {
                const cancelled = this._abortError();
                cancelled.sentChunks = false;
                throw cancelled;
            }
            const err = new Error("AI provider request failed.");
            err.status = 503;
            err.code = error?.name === "TimeoutError" ? "timeout" : "network";
            err.sentChunks = false;
            throw err;
        }
        if (!response.ok) {
            const err = new Error("AI provider returned an unsuccessful response.");
            err.code = response.status === 413
                ? "context_too_large"
                : response.status === 429
                    ? "rate_limited"
                    : response.status === 401 || response.status === 403
                        ? "provider_auth_error"
                        : response.status === 402 ? "billing_or_quota"
                            : response.status === 400 || response.status === 404 || response.status === 422
                                ? "provider_request_error" : "provider_error";
            err.status = response.status === 429 || response.status === 413
                ? 429
                : response.status === 401 || response.status === 403 ? 502 : response.status === 402 ? 402 : 503;
            err.providerStatus = response.status;
            err.sentChunks = false;
            throw err;
        }

        let fullText = "";
        let usage = null;
        let sentChunks = false;
        const throwIfAborted = () => {
            if (signal.aborted) {
                const error = this._abortError();
                error.sentChunks = sentChunks;
                throw error;
            }
        };
        const consume = (line) => {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) return;
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === "[DONE]") return;
            let parsed;
            try {
                parsed = JSON.parse(payload);
            } catch {
                return; // Ignore non-JSON provider heartbeat lines.
            }
            const usageDelta = parsed?.usage ?? parsed?.message?.usage;
            if (usageDelta && typeof usageDelta === "object") usage = { ...(usage ?? {}), ...usageDelta };
            if (parsed?.usageMetadata && typeof parsed.usageMetadata === "object") {
                const meta = parsed.usageMetadata;
                usage = {
                    ...(usage ?? {}),
                    ...(Number.isFinite(meta.promptTokenCount) ? { prompt_tokens: meta.promptTokenCount } : {}),
                    ...(Number.isFinite(meta.candidatesTokenCount) ? { completion_tokens: meta.candidatesTokenCount } : {}),
                    ...(Number.isFinite(meta.totalTokenCount) ? { total_tokens: meta.totalTokenCount } : {}),
                };
            }
            const delta = parsed?.choices?.[0]?.delta?.content
                ?? parsed?.delta?.text
                ?? parsed?.content?.find?.((c) => c.type === "text_delta")?.text
                ?? parsed?.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("")
                ?? (typeof parsed?.choices?.[0]?.delta?.text === "string" ? parsed.choices[0].delta.text : null);
            if (typeof delta === "string" && delta) {
                fullText += delta;
                sentChunks = true;
                onChunk(delta);
            }
        };

        if (response.body && typeof response.body.getReader === "function") {
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            let rejectOnAbort;
            const aborted = new Promise((_, reject) => { rejectOnAbort = reject; });
            // Aborting while no read is pending (e.g. inside onChunk) must not
            // surface as an unhandled rejection; Promise.race still observes it.
            aborted.catch(() => { });
            const rejectForAbort = () => {
                const error = this._abortError();
                error.sentChunks = sentChunks;
                rejectOnAbort(error);
            };
            if (signal.aborted) rejectForAbort();
            else signal.addEventListener("abort", rejectForAbort, { once: true });
            const cancelReader = () => { void reader.cancel().catch(() => { }); };
            signal.addEventListener("abort", cancelReader, { once: true });
            try {
                for (; ;) {
                    throwIfAborted();
                    const readPromise = reader.read();
                    // If abort settles the race first, a later rejection of this
                    // pending read (from reader.cancel()) must not be unhandled.
                    readPromise.catch(() => { });
                    const { done, value } = await Promise.race([readPromise, aborted]);
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split("\n");
                    buffer = lines.pop() ?? "";
                    lines.forEach(consume);
                }
                buffer += decoder.decode();
                if (buffer) consume(buffer);
            } catch (error) {
                if (error?.sentChunks === undefined) error.sentChunks = sentChunks;
                throw error;
            } finally {
                signal.removeEventListener("abort", rejectForAbort);
                signal.removeEventListener("abort", cancelReader);
                reader.releaseLock();
            }
            throwIfAborted();
        }
        throwIfAborted();

        if (!fullText.trim()) {
            // No content was emitted. Never report an empty stream as success:
            // fall back to a non-streaming call so the client receives the
            // answer (or a real error) instead of a falsely complete empty reply.
            const { content: reply, usage: nonStreamUsage } = await this.callProvider(provider, model, history, { maxOutputTokens: model.maxOutputTokens, signal });
            onChunk(reply);
            return { source: provider.id, model: model.id, content: reply, mode, streaming: false, timestamp: new Date().toISOString(), usage: nonStreamUsage ?? null };
        }

        return { source: provider.id, model: model.id, content: fullText, mode, streaming: true, timestamp: new Date().toISOString(), usage };
    }
    async generate({ prompt, messages, mode = "chat", tone, provider, model }) {
        const target = this.resolveTarget({ provider, model });
        if (target.error) {
            const err = new Error(target.error);
            err.status = target.status;
            throw err;
        }
        const { provider: p, model: m } = target;
        if (!isProviderConfigured(p, this.env)) {
            const err = new Error("AI provider is not configured.");
            err.status = 503;
            err.code = "not_configured";
            throw err;
        }

        const full = this.buildMessages({ prompt, messages, mode, tone });
        // Budget input tokens per model (prevents oversized requests).
        const history = budgetHistory(full, m.maxInputTokens);

        try {
            const { content: reply, usage: providerUsage } = await this.callProvider(p, m, history, { maxOutputTokens: m.maxOutputTokens });
            return {
                source: p.id,
                model: m.id,
                content: reply,
                mode,
                usage: {
                    estimatedInputTokens: estimateTokens(history.map((h) => h.content).join(" ")),
                    ...(providerUsage ?? {}),
                },
                timestamp: new Date().toISOString(),
            };
        } catch (error) {
            // Permission, authentication, validation, and quota failures are
            // provider/account state, not transient outages; do not route them
            // to another provider. Fallback only on retryable server/network
            // failures, without repeating a caller's request after a 4xx.
            const policy = this.fallbackPolicy ?? {};
            const shouldFallback = policy.enabled === true
                && resolveRetryableCodes(policy).has(error.code);
            if (shouldFallback) {
                for (const fallbackAttempt of this.fallbackAttempts(p, policy)) {
                    const { provider: fallback, model: fm } = fallbackAttempt;
                    try {
                        const { content: reply, usage: fallbackUsage } = await this.callProvider(
                            fallback,
                            fm,
                            budgetHistory(full, fm.maxInputTokens),
                            { maxOutputTokens: fm.maxOutputTokens },
                        );
                        return {
                            source: fallback.id,
                            model: fm.id,
                            content: reply,
                            mode,
                            usage: {
                                estimatedInputTokens: estimateTokens(history.map((h) => h.content).join(" ")),
                                ...(fallbackUsage ?? {}),
                            },
                            fallback: {
                                used: true,
                                originalProvider: p.id,
                                originalModel: m.id,
                                originalStatus: Number.isInteger(error?.providerStatus) ? error.providerStatus : null,
                                originalCode: typeof error?.code === "string" ? error.code : "provider_error",
                                actualProvider: fallback.id,
                                actualModel: fm.id,
                            },
                            timestamp: new Date().toISOString(),
                        };
                    } catch (fallbackError) {
                        // Try the next bounded candidate; keep the selected
                        // provider's original failure visible if all fail.
                        console.error("Configured AI fallback failed.", {
                            provider: fallback.id,
                            code: typeof fallbackError?.code === "string" ? fallbackError.code : "provider_error",
                            status: Number.isInteger(fallbackError?.providerStatus) ? fallbackError.providerStatus : null,
                        });
                    }
                }
            }
            console.error("AI provider request failed.", {
                name: error instanceof Error ? error.name : "UnknownError",
                code: error?.code,
                status: error?.providerStatus,
            });
            const unavailable = new Error(
                error.code === "context_too_large"
                    ? "The request is too large for the selected model."
                    : error.code === "rate_limited"
                        ? "The AI provider is rate limited. Please try again shortly."
                        : error.code === "billing_or_quota"
                            ? "The AI provider reports a billing or quota restriction."
                            : error.code === "provider_auth_error"
                                ? "The configured AI provider rejected the server credential or account access."
                                : "AI provider request failed.",
            );
            unavailable.status = error.status ?? 503;
            unavailable.code = error.code;
            unavailable.providerStatus = error.providerStatus;
            throw unavailable;
        }
    }
}
