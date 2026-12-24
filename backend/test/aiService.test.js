import test from "node:test";
import assert from "node:assert/strict";
import { AIService } from "../src/ai/ai.service.js";

test("does not return a fabricated response when the provider key is missing", async () => {
    const previousKey = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;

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
