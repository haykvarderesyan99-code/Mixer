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
    constructor({ fetchImpl = fetch, env = process.env } = {}) {
        this.fetch = fetchImpl;
        this.env = env;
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
        const headers = buildAuthHeaders(provider, apiKey);

        let body;
        if (provider.auth === "anthropic") {
            body = {
                model: model.id,
                max_tokens: maxOutputTokens,
                system: history.find((m) => m.role === "system")?.content,
                messages: history.filter((m) => m.role !== "system").map((m) => ({ role: m.role, content: m.content })),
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
            else err.code = "provider_error";
            err.status = response.status === 429 || response.status === 413 ? 429 : 503;
            err.providerStatus = response.status;
            throw err;
        }

        const data = await response.json().catch(() => null);
        const reply = provider.auth === "anthropic"
            ? data?.content?.find?.((c) => c.type === "text")?.text
            : data?.choices?.[0]?.message?.content;
        if (typeof reply !== "string" || !reply.trim()) {
            const err = new Error("AI provider returned an invalid response.");
            err.status = 503;
            err.code = "invalid_response";
            throw err;
        }
        return reply;
    }

    /**
     * Stream a reply from the resolved provider. Invokes `onChunk(text)` for
     * each text delta. Returns the full reply text. Non-streaming providers
     * or missing stream support fall back to a single chunk. Server-side keys
     * only; never exposes credentials.
     */
    async streamGenerate({ prompt, messages, mode = "chat", tone, provider, model, onChunk, signal } = {}) {
        if (signal?.aborted) {
            const error = new Error("AI generation was cancelled.");
            error.name = "AbortError";
            error.code = "aborted";
            throw error;
        }
        const requestSignal = signal
            ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
            : AbortSignal.timeout(30000);
        const throwIfAborted = () => {
            if (requestSignal.aborted) {
                const error = new Error("AI generation was cancelled.");
                error.name = "AbortError";
                error.code = "aborted";
                throw error;
            }
        };
        const safeOnChunk = (text) => {
            throwIfAborted();
            if (typeof onChunk === "function") onChunk(text);
        };
        throwIfAborted();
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
        const history = budgetHistory(full, m.maxInputTokens);
        const apiKey = this.env[p.envKey];
        const url = `${p.baseUrl}${p.chatPath}`;
        const headers = buildAuthHeaders(p, apiKey);
        const body = p.auth === "anthropic"
            ? {
                model: m.id,
                max_tokens: m.maxOutputTokens,
                stream: true,
                system: history.find((h) => h.role === "system")?.content,
                messages: history.filter((h) => h.role !== "system").map((h) => ({ role: h.role, content: h.content })),
            }
            : { model: m.id, messages: history, max_tokens: m.maxOutputTokens, temperature: 0.7, stream: true };

        let response;
        try {
            response = await this.fetch(url, {
                method: "POST", headers, body: JSON.stringify(body), signal: requestSignal,
            });
        } catch (error) {
            if (requestSignal.aborted) {
                const cancelled = new Error("AI generation was cancelled.");
                cancelled.name = "AbortError";
                cancelled.code = "aborted";
                throw cancelled;
            }
            const err = new Error("AI provider request failed.");
            err.status = 503; err.code = error?.name === "TimeoutError" ? "timeout" : "network";
            throw err;
        }
        if (!response.ok) {
            const err = new Error("AI provider returned an unsuccessful response.");
            err.code = response.status === 413 ? "context_too_large" : response.status === 429 ? "rate_limited" : "provider_error";
            err.status = response.status === 429 || response.status === 413 ? 429 : 503;
            err.providerStatus = response.status;
            throw err;
        }
        // Parse an SSE stream into text deltas. Provider-specific event shapes
        // are normalized to plain text chunks.
        let fullText = "";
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
            const delta = parsed?.choices?.[0]?.delta?.content
                ?? parsed?.delta?.text
                ?? parsed?.content?.find?.((c) => c.type === "text_delta")?.text
                ?? (typeof parsed?.choices?.[0]?.delta?.text === "string" ? parsed.choices[0].delta.text : null);
            if (typeof delta === "string" && delta) {
                fullText += delta;
                safeOnChunk(delta);
            }
        };
        if (response.body && typeof response.body.getReader === "function") {
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            const cancelReader = () => { void reader.cancel(); };
            let rejectOnAbort;
            const aborted = new Promise((_, reject) => { rejectOnAbort = reject; });
            const rejectForAbort = () => {
                const error = new Error("AI generation was cancelled.");
                error.name = "AbortError";
                error.code = "aborted";
                rejectOnAbort(error);
            };
            if (requestSignal.aborted) rejectForAbort();
            else requestSignal.addEventListener("abort", rejectForAbort, { once: true });
            requestSignal.addEventListener("abort", cancelReader, { once: true });
            try {
                for (;;) {
                    throwIfAborted();
                    const { done, value } = await Promise.race([reader.read(), aborted]);
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split("\n");
                    buffer = lines.pop() ?? "";
                    lines.forEach(consume);
                }
                buffer += decoder.decode();
                if (buffer) consume(buffer);
            } finally {
                requestSignal.removeEventListener("abort", cancelReader);
                requestSignal.removeEventListener("abort", rejectForAbort);
                reader.releaseLock();
            }
            throwIfAborted();
        }
        throwIfAborted();
        if (!fullText.trim()) {
            // Fall back to a non-streaming call if the provider returned no deltas.
            const reply = await this.callProvider(p, m, history, { maxOutputTokens: m.maxOutputTokens, signal });
            safeOnChunk(reply);
            return { source: p.id, model: m.id, content: reply, mode, streaming: true, timestamp: new Date().toISOString() };
        }
        return { source: p.id, model: m.id, content: fullText, mode, streaming: true, timestamp: new Date().toISOString() };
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
            const reply = await this.callProvider(p, m, history, { maxOutputTokens: m.maxOutputTokens });
            return {
                source: p.id,
                model: m.id,
                content: reply,
                mode,
                usage: {
                    estimatedInputTokens: estimateTokens(history.map((h) => h.content).join(" ")),
                },
                timestamp: new Date().toISOString(),
            };
        } catch (error) {
            // Try a fallback provider only when one is configured and the
            // failure isn't a caller/context error we should surface directly.
            if (error.code !== "context_too_large") {
                const fallback = Object.values(PROVIDERS).find(
                    (candidate) => candidate.id !== p.id && isProviderConfigured(candidate, this.env),
                );
                if (fallback) {
                    try {
                        const fm = fallback.models[0];
                        const reply = await this.callProvider(fallback, fm, budgetHistory(full, fm.maxInputTokens), { maxOutputTokens: fm.maxOutputTokens });
                        return {
                            source: fallback.id,
                            model: fm.id,
                            content: reply,
                            mode,
                            fallback: true,
                            timestamp: new Date().toISOString(),
                        };
                    } catch {
                        // fall through to normalized error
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
                        : "AI provider request failed.",
            );
            unavailable.status = error.status ?? 503;
            unavailable.code = error.code;
            throw unavailable;
        }
    }
}
