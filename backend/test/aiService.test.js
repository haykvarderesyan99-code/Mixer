import test from "node:test";
import assert from "node:assert/strict";
import { AIService, buildFallbackPolicy, DEFAULT_FALLBACK_ORDER } from "../src/ai/ai.service.js";
import { PROVIDERS } from "../src/ai/providers.js";

test("does not return a fabricated response when the provider key is missing", async () => {
    const previousKey = process.env.DEEPSEEK_API_KEY;
    const previousOpenAIKey = process.env.OPENAI_API_KEY;
    const previousAnthropicKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;

    try {
        await assert.rejects(
            new AIService().generate({ prompt: "hello", mode: "chat", tone: "professional" }),
            (error) => error.status === 503,
        );
    } finally {
        if (previousKey === undefined) {
            delete process.env.DEEPSEEK_API_KEY;
        } else {
            process.env.DEEPSEEK_API_KEY = previousKey;
        }
        if (previousOpenAIKey === undefined) {
            delete process.env.OPENAI_API_KEY;
        } else {
            process.env.OPENAI_API_KEY = previousOpenAIKey;
        }
        if (previousAnthropicKey === undefined) {
            delete process.env.ANTHROPIC_API_KEY;
        } else {
            process.env.ANTHROPIC_API_KEY = previousAnthropicKey;
        }
    }
});


test("streamGenerate parses provider deltas and passes the abort signal to fetch", async () => {
    const chunks = [
        'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":" world"}}]}\n\n',
        "data: [DONE]\n\n",
    ];
    const encoder = new TextEncoder();
    const body = new ReadableStream({
        start(controller) {
            chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
            controller.close();
        },
    });
    let fetchSignal;
    const received = [];
    const service = new AIService({
        env: { OPENAI_API_KEY: "unit-test-key" },
        fetchImpl: async (_url, options) => {
            fetchSignal = options.signal;
            return { ok: true, body };
        },
    });
    const cancel = new AbortController();
    const result = await service.streamGenerate({
        prompt: "Say hello",
        provider: "openai",
        model: "gpt-4o-mini",
        signal: cancel.signal,
        onChunk: (chunk) => received.push(chunk),
    });

    assert.equal(result.content, "Hello world");
    assert.deepEqual(received, ["Hello", " world"]);
    assert.equal(fetchSignal.aborted, false);
});

test("streamGenerate stops and rejects when its caller cancels", async () => {
    const controller = new AbortController();
    const service = new AIService({
        env: { OPENAI_API_KEY: "unit-test-key" },
        fetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => {
                const error = new Error("aborted");
                error.name = "AbortError";
                reject(error);
            }, { once: true });
        }),
    });
    const pending = service.streamGenerate({
        prompt: "Wait",
        provider: "openai",
        model: "gpt-4o-mini",
        signal: controller.signal,
    });
    controller.abort();

    await assert.rejects(pending, (error) => error.name === "AbortError" && error.code === "aborted");
});


test("streamGenerate cancels an in-progress response reader promptly", async () => {
    let fetchSignal;
    let cancelled = false;
    const service = new AIService({
        env: { OPENAI_API_KEY: "unit-test-key" },
        fetchImpl: async (_url, options) => {
            fetchSignal = options.signal;
            return {
                ok: true,
                body: new ReadableStream({
                    pull() { return new Promise(() => {}); },
                    cancel() { cancelled = true; },
                }),
            };
        },
    });
    const controller = new AbortController();
    const pending = service.streamGenerate({
        prompt: "Wait for a stream chunk",
        provider: "openai",
        model: "gpt-4o-mini",
        signal: controller.signal,
    });
    await new Promise((resolve) => setImmediate(resolve));
    controller.abort();

    await assert.rejects(pending, (error) => error.name === "AbortError" && error.code === "aborted");
    assert.equal(fetchSignal.aborted, true);
    assert.equal(cancelled, true);
});

test("reports upstream provider authentication status without logging credential data", async () => {
    const service = new AIService({
        env: { DEEPSEEK_API_KEY: "primary-key", OPENAI_API_KEY: "fallback-key" },
        fetchImpl: async () => ({
            ok: false,
            status: 402,
            json: async () => ({ error: { message: "account billing detail that must not be exposed" } }),
        }),
    });

    await assert.rejects(
        service.generate({ prompt: "safe test", provider: "deepseek", model: "deepseek-flash" }),
        (error) => {
            assert.equal(error.status, 402);
            assert.equal(error.providerStatus, 402);
            assert.equal(error.code, "billing_or_quota");
            assert.match(error.message, /billing or quota/);
            assert.ok(!error.message.includes("account billing detail"));
            return true;
        },
    );
});

test("does not mask stream provider authentication errors as generic outages", async () => {
    const service = new AIService({
        env: { DEEPSEEK_API_KEY: "primary-key" },
        fetchImpl: async () => ({ ok: false, status: 403 }),
    });

    await assert.rejects(
        service.streamGenerate({ prompt: "safe test", provider: "deepseek", model: "deepseek-flash" }),
        (error) => error.code === "provider_auth_error" && error.status === 502 && error.providerStatus === 403,
    );
});

test("streamGenerate falls back to another provider when the primary fails before any chunk", async () => {
    const calls = [];
    const encoder = new TextEncoder();
    const sse = (content) => [
        `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
        "data: [DONE]\n\n",
    ].map((chunk) => encoder.encode(chunk));
    const service = new AIService({
        env: { DEEPSEEK_API_KEY: "primary", OPENAI_API_KEY: "fallback" },
        fallbackPolicy: { enabled: true, providerIds: ["openai"], retryableCodes: ["network", "timeout", "provider_error"] },
        fetchImpl: async (url) => {
            calls.push(url);
            if (url.includes("api.deepseek.com")) return { ok: false, status: 503, json: async () => ({}) };
            return { ok: true, body: new ReadableStream({ start(c) { sse("fallback stream reply").forEach((chunk) => c.enqueue(chunk)); c.close(); } }) };
        },
    });
    const received = [];
    const result = await service.streamGenerate({
        prompt: "hi",
        provider: "deepseek",
        model: "deepseek-flash",
        onChunk: (chunk) => received.push(chunk),
    });
    assert.equal(result.content, "fallback stream reply");
    assert.equal(result.source, "openai");
    assert.deepEqual(received, ["fallback stream reply"]);
    assert.equal(calls.length, 2);
    assert.ok(calls[0].includes("api.deepseek.com"));
    assert.ok(calls[1].includes("api.openai.com"));
});

test("streamGenerate does not fall back after partial chunks were emitted", async () => {
    const calls = [];
    const encoder = new TextEncoder();
    const service = new AIService({
        env: { DEEPSEEK_API_KEY: "primary", OPENAI_API_KEY: "fallback" },
        fallbackPolicy: { enabled: true, providerIds: ["openai"], retryableCodes: ["network", "timeout", "provider_error"] },
        fetchImpl: async (url) => {
            calls.push(url);
if (url.includes("api.deepseek.com")) {
                // Emit one chunk, then error on the next read (simulating a
                // dropped connection after partial output). Must NOT fall back.
                let first = true;
                return {
                    ok: true,
                    body: new ReadableStream({
                        pull(controller) {
                            if (first) {
                                first = false;
                                controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n`));
                            } else {
                                controller.error(new Error("stream dropped"));
                            }
                        },
                    }),
                };
            }
            return { ok: true, body: new ReadableStream({ start(c) { c.close(); } }) };
        },
    });
    await assert.rejects(
        service.streamGenerate({ prompt: "hi", provider: "deepseek", model: "deepseek-flash", onChunk: () => {} }),
        (error) => error.sentChunks === true,
    );
    assert.equal(calls.length, 1, "must not fall back once partial output was emitted");
    assert.ok(calls[0].includes("api.deepseek.com"));
});

test("streamGenerate does not fall back on non-retryable status codes", async () => {
    for (const status of [400, 401, 402, 403, 404, 413, 422, 429]) {
        await new Promise((resolve) => setImmediate(resolve));
        const calls = [];
        const service = new AIService({
            env: { DEEPSEEK_API_KEY: "primary", OPENAI_API_KEY: "fallback" },
            fallbackPolicy: { enabled: true, providerIds: ["openai"], retryableCodes: ["network", "timeout", "provider_error"] },
            fetchImpl: async (url) => {
                calls.push(url);
                return { ok: false, status, json: async () => ({}) };
            },
        });
        await assert.rejects(
            service.streamGenerate({ prompt: "hi", provider: "deepseek", model: "deepseek-flash" }),
            (error) => error.providerStatus === status,
        );
        assert.ok(calls.every((url) => url.includes("api.deepseek.com")), `HTTP ${status} must not fall back to another provider`);
        // HTTP 400 is retried once without stream_options (same provider, nothing generated).
        assert.equal(calls.length, status === 400 ? 2 : 1, `HTTP ${status} provider call count`);
    }
});

test("streamGenerate accumulates usage metadata from provider response", async () => {
    const encoder = new TextEncoder();
    const service = new AIService({
        env: { OPENAI_API_KEY: "k" },
        fetchImpl: async () => ({
            ok: true,
            body: new ReadableStream({
                start(c) {
                    c.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "hi" } }] })}\n\n`));
                    c.enqueue(encoder.encode(`data: ${JSON.stringify({ usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } })}\n\n`));
                    c.enqueue(encoder.encode("data: [DONE]\n\n"));
                    c.close();
                },
            }),
        }),
    });
    const result = await service.streamGenerate({ prompt: "hi", provider: "openai", model: "gpt-4o-mini" });
    assert.equal(result.content, "hi");
    assert.deepEqual(result.usage, { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 });
});

test("buildFallbackPolicy is enabled by default with an explicit provider order and bounded attempts", () => {
    assert.deepEqual(buildFallbackPolicy({}), {
        enabled: true,
        providerIds: DEFAULT_FALLBACK_ORDER,
        maxAttempts: 3,
        retryableCodes: ["network", "timeout", "provider_error"],
    });
    assert.deepEqual(DEFAULT_FALLBACK_ORDER, ["groq", "gemini", "openai", "deepseek", "openrouter", "anthropic"]);
    const disabled = buildFallbackPolicy({ AI_FALLBACK_ENABLED: "false" });
    assert.equal(disabled.enabled, false);
    const custom = buildFallbackPolicy({
        AI_FALLBACK_PROVIDERS: "openai, anthropic",
        AI_FALLBACK_RETRYABLE_CODES: "network,timeout",
        AI_FALLBACK_MAX_ATTEMPTS: "9",
    });
    assert.deepEqual(custom.providerIds, ["openai", "anthropic"]);
    assert.deepEqual(custom.retryableCodes, ["network", "timeout"]);
    assert.equal(custom.maxAttempts, 6);
});

test("buildFallbackPolicy ignores non-true enable values", () => {
    for (const value of ["", "0", "false", "FALSE", "yes"]) {
        assert.equal(buildFallbackPolicy({ AI_FALLBACK_ENABLED: value }).enabled, false, `value ${value}`);
    }
});

test("production default service falls back automatically to the first configured candidate in the approved order", async () => {
    const encoder = new TextEncoder();
    const makeFetch = () => async (url) => {
        if (url.includes("api.deepseek.com")) return { ok: false, status: 503, json: async () => ({}) };
        return { ok: true, body: new ReadableStream({ start(c) { c.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "fallback stream reply" } }] })}\n\n`)); c.close(); } }) };
    };

    // Owner-approved default: automatic fallback to the first configured candidate in order.
    const defaultService = new AIService({
        env: { DEEPSEEK_API_KEY: "p", OPENAI_API_KEY: "f" },
        fetchImpl: makeFetch(),
    });
    const fallback = await defaultService.streamGenerate({ prompt: "hi", provider: "deepseek", model: "deepseek-flash", onChunk: () => {} });
    assert.equal(fallback.source, "openai");
    assert.equal(fallback.content, "fallback stream reply");
    assert.deepEqual(fallback.fallback, {
        used: true,
        originalProvider: "deepseek",
        originalModel: "deepseek-flash",
        actualProvider: "openai",
        actualModel: "gpt-4o-mini",
    });

    // Disabling fallback explicitly stops retries.
    const disabledService = new AIService({
        env: { DEEPSEEK_API_KEY: "p", OPENAI_API_KEY: "f" },
        fallbackPolicy: buildFallbackPolicy({ AI_FALLBACK_ENABLED: "false" }),
        fetchImpl: makeFetch(),
    });
    await assert.rejects(
        disabledService.streamGenerate({ prompt: "hi", provider: "deepseek", model: "deepseek-flash", onChunk: () => {} }),
        (error) => error.code === "provider_error" && error.sentChunks === false,
    );
});

test("streamGenerate does not report fallback metadata when no fallback occurred", async () => {
    const encoder = new TextEncoder();
    const service = new AIService({
        env: { OPENAI_API_KEY: "k" },
        fallbackPolicy: buildFallbackPolicy({ AI_FALLBACK_ENABLED: "true", AI_FALLBACK_PROVIDERS: ["deepseek"] }),
        fetchImpl: async () => ({
            ok: true,
            body: new ReadableStream({
                start(c) {
                    c.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "direct reply" } }] })}\n\n`));
                    c.enqueue(encoder.encode("data: [DONE]\n\n"));
                    c.close();
                },
            }),
        }),
    });
    const result = await service.streamGenerate({ prompt: "hi", provider: "openai", model: "gpt-4o-mini", onChunk: () => {} });
    assert.equal(result.content, "direct reply");
    assert.equal(result.fallback, null);
});

test("Gemini stream with no content falls back to non-streaming instead of reporting an empty success", async () => {
    const service = new AIService({
        env: { GEMINI_API_KEY: "k" },
        fetchImpl: async (url) => {
            if (url.includes("/openai/chat/completions") && url.includes("stream")) {
                return { ok: true, body: new ReadableStream({ start(c) { c.close(); } }) };
            }
            return { ok: true, json: async () => ({ choices: [{ message: { content: "gemini answer" } }] }) };
        },
    });
    const result = await service.streamGenerate({ prompt: "hi", provider: "gemini", model: "gemini-3.5-flash-lite", onChunk: () => {} });
    assert.equal(result.content, "gemini answer");
    assert.equal(result.streaming, false);
});

test("streamGenerate fallback honours configured retryable codes instead of a hardcoded set", async () => {
    const calls = [];
    const service = new AIService({
        env: { DEEPSEEK_API_KEY: "primary", OPENAI_API_KEY: "fallback" },
        // Only network/timeout are retryable: a 5xx provider_error must NOT fall back.
        fallbackPolicy: { enabled: true, providerIds: ["openai"], retryableCodes: ["network", "timeout"] },
        fetchImpl: async (url) => { calls.push(url); return { ok: false, status: 503, json: async () => ({}) }; },
    });
    await assert.rejects(
        service.streamGenerate({ prompt: "hi", provider: "deepseek", model: "deepseek-flash", onChunk: () => {} }),
        (error) => error.code === "provider_error",
    );
    assert.equal(calls.length, 1);
});

test("non-retryable codes never fall back even when listed in the fallback policy", async () => {
    for (const [status, code] of [[429, "rate_limited"], [402, "billing_or_quota"], [401, "provider_auth_error"], [413, "context_too_large"]]) {
        const calls = [];
        const service = new AIService({
            env: { DEEPSEEK_API_KEY: "primary", OPENAI_API_KEY: "fallback" },
            fallbackPolicy: { enabled: true, providerIds: ["openai"], retryableCodes: [code] },
            fetchImpl: async (url) => { calls.push(url); return { ok: false, status, json: async () => ({}) }; },
        });
        await assert.rejects(
            service.streamGenerate({ prompt: "hi", provider: "deepseek", model: "deepseek-flash", onChunk: () => {} }),
            (error) => error.code === code,
        );
        assert.equal(calls.length, 1, `${code} must not trigger fallback`);
    }
});

test("generate fallback honours configured retryable codes", async () => {
    const calls = [];
    const service = new AIService({
        env: { DEEPSEEK_API_KEY: "primary", OPENAI_API_KEY: "fallback" },
        fallbackPolicy: { enabled: true, providerIds: ["openai"], retryableCodes: ["network"] },
        fetchImpl: async (url) => { calls.push(url); return { ok: false, status: 503, json: async () => ({}) }; },
    });
    await assert.rejects(
        service.generate({ prompt: "hi", provider: "deepseek", model: "deepseek-flash" }),
        (error) => error.code === "provider_error",
    );
    assert.equal(calls.length, 1);
});

test("streamGenerate handles abort triggered synchronously inside onChunk", async () => {
    const encoder = new TextEncoder();
    const controller = new AbortController();
    let chunks = 0;
    const service = new AIService({
        env: { OPENAI_API_KEY: "k" },
        fetchImpl: async () => ({
            ok: true,
            body: new ReadableStream({
         start(c) {
             c.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "one" } }] })}\n\n`));
             c.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "two" } }] })}\n\n`));
             c.close();
                },
            }),
        }),
    });
    await assert.rejects(
        service.streamGenerate({
            prompt: "hi",
            provider: "openai",
            model: "gpt-4o-mini",
            signal: controller.signal,
            onChunk: () => {
         chunks += 1;
                if (chunks === 1) controller.abort();
            },
        }),
        (error) => error.code === "aborted" && error.sentChunks === true,
    );
});

test("streamGenerate does not leak unhandled rejections when a pending read rejects after abort", async () => {
    const controller = new AbortController();
    let rejectRead;
    const reader = {
        read() {
            return new Promise((_, reject) => { rejectRead = reject; });
        },
        cancel() {
            rejectRead?.(new DOMException("This operation was aborted", "AbortError"));
            return Promise.resolve();
        },
        releaseLock() {},
    };
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
        const service = new AIService({
            env: { OPENAI_API_KEY: "k" },
            fetchImpl: async () => ({ ok: true, body: { getReader: () => reader } }),
        });
        const pending = service.streamGenerate({
            prompt: "hi", provider: "openai", model: "gpt-4o-mini",
            signal: controller.signal, onChunk: () => {},
        });
        await new Promise((resolve) => setImmediate(resolve));
        controller.abort();
        await assert.rejects(pending, (error) => error.code === "aborted");
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(unhandled.length, 0, "no unhandled rejections");
    } finally {
        process.removeListener("unhandledRejection", onUnhandled);
    }
});

test("automatic fallback caps total attempts with maxAttempts", async () => {
    const calls = [];
    const service = new AIService({
        env: { DEEPSEEK_API_KEY: "k", GROQ_API_KEY: "k", OPENAI_API_KEY: "k", ANTHROPIC_API_KEY: "k" },
        fallbackPolicy: { enabled: true, providerIds: ["groq", "openai", "anthropic"], retryableCodes: ["provider_error"], maxAttempts: 2 },
        fetchImpl: async (url) => { calls.push(url); return { ok: false, status: 503, json: async () => ({}) }; },
    });
    await assert.rejects(service.streamGenerate({ prompt: "hi", provider: "deepseek", model: "deepseek-flash", onChunk: () => {} }));
    assert.equal(calls.length, 2, "primary + at most one fallback candidate");
});

test("generate falls back successfully to another configured provider", async () => {
    const calls = [];
    const service = new AIService({
        env: { DEEPSEEK_API_KEY: "primary", GROQ_API_KEY: "fallback" },
        fallbackPolicy: { enabled: true, providerIds: ["groq"], retryableCodes: ["provider_error"] },
        fetchImpl: async (url) => {
            calls.push(url);
            if (url.includes("api.deepseek.com")) return { ok: false, status: 503, json: async () => ({}) };
            return { ok: true, json: async () => ({ choices: [{ message: { content: "fallback reply" } }] }) };
        },
    });
    const result = await service.generate({ prompt: "hi", provider: "deepseek", model: "deepseek-flash" });
    assert.equal(result.content, "fallback reply");
    assert.equal(result.source, "groq");
    assert.equal(result.model, "openai/gpt-oss-120b");
    assert.deepEqual(result.fallback, {
        used: true,
        originalProvider: "deepseek",
        originalModel: "deepseek-flash",
        originalStatus: 503,
        originalCode: "provider_error",
        actualProvider: "groq",
        actualModel: "openai/gpt-oss-120b",
    });
    assert.equal(calls.length, 2);
});

test("generate does not fall back on non-retryable failure and preserves original error", async () => {
    const calls = [];
    const service = new AIService({
        env: { DEEPSEEK_API_KEY: "primary", GROQ_API_KEY: "fallback" },
        fallbackPolicy: { enabled: true, providerIds: ["groq"], retryableCodes: ["provider_error"] },
        fetchImpl: async (url) => { calls.push(url); return { ok: false, status: 402, json: async () => ({}) }; },
    });
    await assert.rejects(
        service.generate({ prompt: "hi", provider: "deepseek", model: "deepseek-flash" }),
        (error) => error.code === "billing_or_quota" && error.status === 402,
    );
    assert.equal(calls.length, 1, "billing/quota must not trigger fallback");
});

test("generate preserves original error when all fallback candidates fail", async () => {
    const calls = [];
    const service = new AIService({
        env: { DEEPSEEK_API_KEY: "primary", GROQ_API_KEY: "fallback1", OPENAI_API_KEY: "fallback2" },
        fallbackPolicy: { enabled: true, providerIds: ["groq", "openai"], retryableCodes: ["provider_error"], maxAttempts: 3 },
        fetchImpl: async (url) => { calls.push(url); return { ok: false, status: 503, json: async () => ({}) }; },
    });
    await assert.rejects(
        service.generate({ prompt: "hi", provider: "deepseek", model: "deepseek-flash" }),
        (error) => error.code === "provider_error",
    );
    assert.equal(calls.length, 3, "primary + 2 fallback candidates = 3 total attempts");
});
