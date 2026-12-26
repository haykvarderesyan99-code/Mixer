import test from "node:test";
import assert from "node:assert/strict";
import { AIService } from "../src/ai/ai.service.js";
import { PROVIDERS, budgetHistory, checkConfiguredModels, estimateTokens, listConfiguredModels, buildAuthHeaders, getProviderCapabilities, getModelCapabilities } from "../src/ai/providers.js";
import { validateAIRequest } from "../src/ai/ai.validation.js";

test("registry exposes configured state without any secret values", () => {
    const env = { DEEPSEEK_API_KEY: "secret-value-xyz" };
    const list = listConfiguredModels(env);
    const deepseek = list.find((p) => p.provider === "deepseek");
    assert.equal(deepseek.configured, true);
    assert.equal(list.find((p) => p.provider === "groq").configured, false);
    assert.ok(!JSON.stringify(list).includes("secret-value-xyz"), "must not leak key");
    const headers = buildAuthHeaders(PROVIDERS.deepseek, "secret-value-xyz");
    assert.equal(headers.Authorization, "Bearer secret-value-xyz");
    assert.equal(list.find((p) => p.provider === "deepseek").status, "configured_unverified");
    const gemini = buildAuthHeaders(PROVIDERS.gemini, "gemini-test-key");
    assert.equal(gemini["x-goog-api-key"], "gemini-test-key");
    assert.equal(gemini.Authorization, undefined);
    const anthropic = buildAuthHeaders(PROVIDERS.anthropic, "k");
    assert.equal(anthropic["x-api-key"], "k");
    assert.equal(anthropic["anthropic-version"], "2023-06-01");
});

test("budgetHistory trims oversized histories to the model input budget (Groq TPM class)", () => {
    const big = "x".repeat(4000); // ~1000 tokens
    const messages = [
        { role: "system", content: "sys" },
        ...Array.from({ length: 10 }, () => ({ role: "user", content: big })),
    ];
    const trimmed = budgetHistory(messages, 6000);
    const total = trimmed.reduce((n, m) => n + estimateTokens(m.content), 0);
    assert.ok(total <= 6000, `budget exceeded: ${total}`);
    assert.equal(trimmed.at(-1).role, "user");
    // A single oversized user message is truncated to fit.
    const single = budgetHistory([{ role: "user", content: "y".repeat(200000) }], 1000);
    assert.ok(single[0].content.length <= 4000);
});

test("provider registry uses current DeepSeek and OpenRouter API routes/models", () => {
    assert.equal(PROVIDERS.deepseek.models[0].id, "deepseek-flash");
    assert.equal(`${PROVIDERS.deepseek.baseUrl}${PROVIDERS.deepseek.chatPath}`, "https://api.deepseek.com/v1/chat/completions");
    assert.equal(PROVIDERS.openrouter.envKey, "OPENROUTER_API_KEY");
    assert.equal(`${PROVIDERS.openrouter.baseUrl}${PROVIDERS.openrouter.chatPath}`, "https://openrouter.ai/api/v1/chat/completions");
    assert.ok(PROVIDERS.deepseek.models.some((model) => model.id === "deepseek-flash"));
});

test("generate calls the OpenAI-compatible provider and returns reply with source/model", async () => {
    let captured;
    const fetchImpl = async (url, init) => {
        captured = { url, init, body: JSON.parse(init.body) };
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Hello from model" } }] }) };
    };
    const svc = new AIService({ fetchImpl, env: { DEEPSEEK_API_KEY: "k" } });
    const result = await svc.generate({ prompt: "hi", mode: "chat", tone: "professional" });
    assert.equal(result.content, "Hello from model");
    assert.equal(result.source, "deepseek");
    assert.equal(captured.url, "https://api.deepseek.com/v1/chat/completions");
    assert.equal(captured.init.headers.Authorization, "Bearer k");
    assert.equal(captured.body.model, "deepseek-flash");
});

test("OpenRouter is explicitly selectable and uses its backend credential", async () => {
    let captured;
    const svc = new AIService({
        fetchImpl: async (url, init) => {
            captured = { url, init, body: JSON.parse(init.body) };
            return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "OpenRouter response" } }] }) };
        },
        env: { OPENROUTER_API_KEY: "test-openrouter-key" },
    });

    const result = await svc.generate({
        prompt: "hello",
        provider: "openrouter",
        model: "openai/gpt-4o-mini",
    });

    assert.equal(result.source, "openrouter");
    assert.equal(captured.url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(captured.init.headers.Authorization, "Bearer test-openrouter-key");
    assert.equal(captured.body.model, "openai/gpt-4o-mini");
});

test("generate supports explicit provider/model selection and Anthropic format", async () => {
    let captured;
    const fetchImpl = async (url, init) => {
        captured = { url, init, body: JSON.parse(init.body) };
        return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "Claude reply" }] }) };
    };
    const svc = new AIService({ fetchImpl, env: { ANTHROPIC_API_KEY: "ak" } });
    const result = await svc.generate({ prompt: "hi", mode: "chat", tone: "professional", provider: "anthropic", model: "claude-3-5-haiku-20241022" });
    assert.equal(result.content, "Claude reply");
    assert.equal(result.source, "anthropic");
    assert.equal(captured.url, "https://api.anthropic.com/v1/messages");
    assert.equal(captured.init.headers["x-api-key"], "ak");
    assert.equal(captured.body.model, "claude-3-5-haiku-20241022");
});

test("unknown provider/model is rejected by validation and service", async () => {
    assert.match(validateAIRequest({ prompt: "hi", provider: "nope", model: "x" }).error, /Unknown AI provider/);
    assert.match(validateAIRequest({ prompt: "hi", provider: "deepseek", model: "bogus" }).error, /Unknown model/);
    const svc = new AIService({ fetchImpl: async () => ({ ok: true }), env: { DEEPSEEK_API_KEY: "k" } });
    await assert.rejects(svc.generate({ prompt: "hi", provider: "nope", model: "x" }), (e) => e.status === 400);
});

test("provider errors are normalized: 413 -> 429 context_too_large, 429 -> rate_limited, no key leak", async () => {
    const fetchImpl = async () => ({ ok: false, status: 413, json: async () => ({ error: { message: "TPM 8000 exceeded secret" } }) });
    const svc = new AIService({ fetchImpl, env: { GROQ_API_KEY: "groq-secret" } });
    await assert.rejects(
        svc.generate({ prompt: "hi", provider: "groq", model: "openai/gpt-oss-120b" }),
        (e) => e.status === 429 && e.code === "context_too_large" && !String(e.message).includes("groq-secret"),
    );
});

test("fallback to another configured provider after a retryable 5xx failure", async () => {
    const calls = [];
    const fetchImpl = async (url) => {
        calls.push(url);
        if (url.includes("api.deepseek.com")) return { ok: false, status: 503, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "fallback reply" } }] }) };
    };
    const svc = new AIService({
        fetchImpl,
        env: { DEEPSEEK_API_KEY: "k", OPENAI_API_KEY: "ok" },
        fallbackPolicy: { enabled: true, providerIds: ["openai"], retryableCodes: ["provider_error"] },
    });
    const result = await svc.generate({ prompt: "hi", mode: "chat", tone: "professional" });
    assert.equal(result.content, "fallback reply");
    assert.equal(result.fallback.used, true);
    assert.equal(result.fallback.originalProvider, "deepseek");
    assert.equal(result.fallback.originalStatus, 503);
    assert.equal(calls.length, 2);
});

test("does not fallback after provider permission, authentication, or quota failures", async (t) => {
    for (const status of [401, 402, 403, 429]) {
        await t.test(`HTTP ${status} is returned without a second provider call`, async () => {
            const calls = [];
            const svc = new AIService({
                fetchImpl: async (url) => {
                    calls.push(url);
                    return { ok: false, status, json: async () => ({ error: { message: "sensitive upstream detail" } }) };
                },
                env: { DEEPSEEK_API_KEY: "primary-key", OPENAI_API_KEY: "fallback-key" },
            });

            await assert.rejects(
                svc.generate({ prompt: "hello", provider: "deepseek", model: "deepseek-flash" }),
                (error) => {
                    assert.equal(error.code, status === 429 ? "rate_limited" : status === 402 ? "billing_or_quota" : "provider_auth_error");
                    assert.equal(error.status, status === 429 ? 429 : status === 402 ? 402 : 502);
                    assert.equal(error.providerStatus, status);
                    assert.ok(!error.message.includes("sensitive upstream detail"));
                    return true;
                },
            );
            assert.equal(calls.length, 1);
            assert.ok(calls[0].includes("api.deepseek.com"));
        });
    }
});

test("AI provider authentication failures are actionable, redacted, and do not trigger fallback", async (t) => {
    for (const status of [401, 403]) {
        await t.test(`HTTP ${status} identifies provider credential or access failure`, async () => {
            const calls = [];
            const svc = new AIService({
                fetchImpl: async (url) => {
                    calls.push(url);
                    return { ok: false, status, json: async () => ({ error: { message: "private upstream credential details" } }) };
                },
                env: { DEEPSEEK_API_KEY: "primary-key", OPENAI_API_KEY: "fallback-key" },
            });

            await assert.rejects(
                svc.generate({ prompt: "safe test", provider: "deepseek", model: "deepseek-flash" }),
                (error) => {
                    assert.equal(error.code, "provider_auth_error");
                    assert.equal(error.status, 502);
                    assert.equal(error.providerStatus, status);
                    assert.match(error.message, /credential or account access/);
                    assert.ok(!error.message.includes("private upstream credential details"));
                    return true;
                },
            );
            assert.equal(calls.length, 1);
        });
    }
});

test("provider model check distinguishes configured, model availability, and unauthorized failures without exposing secrets", async () => {
    const secret = "provider-secret-that-must-not-appear";
    const result = await checkConfiguredModels({
        env: { DEEPSEEK_API_KEY: secret, OPENROUTER_API_KEY: secret, ANTHROPIC_API_KEY: secret, OPENAI_API_KEY: "", GROQ_API_KEY: "", GEMINI_API_KEY: "" },
        fetchImpl: async (url, init) => {
            assert.ok(init.headers.Authorization === `Bearer ${secret}` || init.headers["x-api-key"] === secret || init.headers["x-goog-api-key"] === secret);
            assert.ok(!url.includes(secret));
            if (url.includes("openrouter")) return { ok: false, status: 401 };
            if (url.includes("anthropic")) return { ok: true, status: 200, json: async () => ({ data: [{ id: "claude-sonnet-4-20250514" }] }) };
            return { ok: true, status: 200, json: async () => ({ data: [{ id: "deepseek-flash" }] }) };
        },
    });

    const deepseek = result.find((provider) => provider.provider === "deepseek");
    const openrouter = result.find((provider) => provider.provider === "openrouter");
    const anthropic = result.find((provider) => provider.provider === "anthropic");
    const openai = result.find((provider) => provider.provider === "openai");
    assert.equal(deepseek.status, "available");
    assert.equal(deepseek.models[0].availability, "available");
    assert.equal(openrouter.status, "authentication_error");
    assert.equal(openrouter.httpStatus, 401);
    assert.equal(anthropic.models.find((model) => model.id === "claude-sonnet-4-20250514").availability, "available");
    assert.equal(anthropic.models.find((model) => model.id === "claude-3-5-haiku-20241022").availability, "model_unavailable");
    assert.equal(openai.status, "not_configured");
    assert.ok(!JSON.stringify(result).includes(secret));
});

test("Gemini chat-compatible adapter uses Bearer auth and parses its candidate response", async () => {
    let captured;
    const svc = new AIService({
        fetchImpl: async (url, init) => {
            captured = { url, headers: init.headers, body: JSON.parse(init.body) };
            return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "Gemini reply" }] } }] }) };
        },
        env: { GEMINI_API_KEY: "test-gemini-key" },
    });
    const result = await svc.generate({ prompt: "hello", provider: "gemini", model: "gemini-3.5-flash-lite" });
    assert.equal(result.content, "Gemini reply");
    assert.equal(captured.headers.Authorization, "Bearer test-gemini-key");
    assert.equal(captured.headers["x-goog-api-key"], undefined);
    assert.equal(captured.body.model, "gemini-3.5-flash-lite");
});

test("checkConfiguredModels validates OpenRouter credentials via /key", async () => {
    const secret = "or-secret-value";
    const result = await checkConfiguredModels({
        env: { OPENROUTER_API_KEY: secret },
        fetchImpl: async (url) => {
            if (url.endsWith("/models")) return { ok: true, status: 200, json: async () => ({ data: [{ id: "openai/gpt-4o-mini" }] }) };
            if (url.endsWith("/key")) return { ok: false, status: 401 };
            throw new Error("unexpected url");
        },
    });
    const openrouter = result.find((p) => p.provider === "openrouter");
    assert.equal(openrouter.status, "authentication_error");
    assert.equal(openrouter.httpStatus, 401);
    assert.ok(!JSON.stringify(result).includes(secret));
});

test("billing and quota responses retain 402 and never fall back", async () => {
    const calls = [];
    const svc = new AIService({
        fetchImpl: async (url) => { calls.push(url); return { ok: false, status: 402 }; },
        env: { DEEPSEEK_API_KEY: "primary", OPENAI_API_KEY: "fallback" },
    });
    await assert.rejects(
        svc.generate({ prompt: "safe", provider: "deepseek", model: "deepseek-flash" }),
        (error) => error.status === 402 && error.providerStatus === 402 && error.code === "billing_or_quota" && /billing or quota/i.test(error.message),
    );
    assert.equal(calls.length, 1);
});

test("provider compatibility matrix exposes explicit capabilities for all six providers", () => {
    const expected = ["openai", "anthropic", "gemini", "deepseek", "openrouter", "groq"];
    assert.deepEqual(Object.keys(PROVIDERS).sort(), [...expected].sort());
    for (const id of expected) {
        const caps = getProviderCapabilities(id);
        assert.ok(caps, `missing capabilities for ${id}`);
        assert.equal(typeof caps.streaming, "boolean");
        assert.equal(typeof caps.systemPrompt, "boolean");
        assert.equal(typeof caps.usage, "boolean");
        assert.equal(typeof caps.toolCalling, "boolean");
        assert.equal(caps.discovery, "live");
        // All six are wired for text generation via a common chat-completions interface.
        assert.ok(PROVIDERS[id].models.length > 0);
        assert.equal(typeof PROVIDERS[id].baseUrl, "string");
        assert.equal(typeof PROVIDERS[id].chatPath, "string");
    }
    // Anthropic is the only provider using a dedicated system field in this build.
    assert.equal(getProviderCapabilities("anthropic").systemPrompt, true);
    for (const id of ["openai", "anthropic", "gemini", "deepseek", "openrouter", "groq"]) {
        if (id !== "anthropic") assert.equal(getProviderCapabilities(id).systemPrompt, false);
    }
});

test("getModelCapabilities merges provider and model metadata without secrets", () => {
    const caps = getModelCapabilities("deepseek", "deepseek-flash");
    assert.ok(caps);
    assert.equal(caps.provider, "deepseek");
    assert.equal(caps.model, "deepseek-flash");
    assert.equal(caps.contextWindow, 1048576);
    assert.equal(caps.streaming, true);
    assert.equal(caps.discovery, "live");
    assert.equal(getModelCapabilities("nope", "x"), null);
    assert.equal(getModelCapabilities("deepseek", "bogus"), null);
});

test("listConfiguredModels exposes capabilities and model token budgets without keys", () => {
    const secretMarker = "unique-secret-marker-xyz";
    const list = listConfiguredModels({ DEEPSEEK_API_KEY: secretMarker });
    const deepseek = list.find((p) => p.provider === "deepseek");
    assert.equal(deepseek.capabilities.streaming, true);
    assert.equal(deepseek.models[0].maxInputTokens, 32000);
    assert.equal(deepseek.models[0].maxOutputTokens, 2048);
    assert.ok(!JSON.stringify(list).includes(secretMarker));
});

test("model-level capabilities inherit provider capabilities instead of a hardcoded downgrade", async () => {
    const list = listConfiguredModels({ ANTHROPIC_API_KEY: "k", DEEPSEEK_API_KEY: "k" });
    const anthropic = list.find((p) => p.provider === "anthropic");
    assert.equal(anthropic.models[0].capabilities.systemPrompt, true);
    assert.equal(anthropic.models[0].capabilities.toolCalling, true);
    assert.equal(anthropic.models[0].capabilities.discovery, "live");
    const deepseek = list.find((p) => p.provider === "deepseek");
    assert.equal(deepseek.models[0].capabilities.toolCalling, true);
    assert.equal(deepseek.models[0].capabilities.discovery, "live");

    const checked = await checkConfiguredModels({
        env: { ANTHROPIC_API_KEY: "k" },
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: "claude-sonnet-4-20250514" }] }) }),
    });
    const checkedAnthropic = checked.find((p) => p.provider === "anthropic");
    assert.equal(checkedAnthropic.models[0].capabilities.systemPrompt, true);
    assert.equal(checkedAnthropic.models[0].capabilities.discovery, "live");
});

test("budgetHistory preserves the system prompt while trimming long histories", () => {
    const big = "x".repeat(4000); // ~1000 tokens
    const messages = [
        { role: "system", content: "MODE INSTRUCTIONS" },
        ...Array.from({ length: 20 }, () => ({ role: "user", content: big })),
    ];
    const trimmed = budgetHistory(messages, 6000);
    assert.equal(trimmed[0].role, "system");
    assert.equal(trimmed[0].content, "MODE INSTRUCTIONS");
    const total = trimmed.reduce((n, m) => n + estimateTokens(m.content), 0);
    assert.ok(total <= 6000, `budget exceeded: ${total}`);
    assert.equal(trimmed.at(-1).role, "user");
});
