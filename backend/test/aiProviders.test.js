import test from "node:test";
import assert from "node:assert/strict";
import { AIService } from "../src/ai/ai.service.js";
import { PROVIDERS, budgetHistory, estimateTokens, listConfiguredModels, buildAuthHeaders } from "../src/ai/providers.js";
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
    assert.equal(captured.body.model, "deepseek-chat");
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

test("fallback to another configured provider when the primary fails", async () => {
    const calls = [];
    const fetchImpl = async (url) => {
        calls.push(url);
        if (url.includes("api.deepseek.com")) return { ok: false, status: 503, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "fallback reply" } }] }) };
    };
    const svc = new AIService({ fetchImpl, env: { DEEPSEEK_API_KEY: "k", OPENAI_API_KEY: "ok" } });
    const result = await svc.generate({ prompt: "hi", mode: "chat", tone: "professional" });
    assert.equal(result.content, "fallback reply");
    assert.equal(result.fallback, true);
    assert.equal(calls.length, 2);
});
