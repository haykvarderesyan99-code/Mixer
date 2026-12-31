import test from "node:test";
import assert from "node:assert/strict";
import { getAIDiagnostics } from "../src/ai/ai.diagnostics.js";
import {
    checkConfiguredModels,
    getProviderActivation,
    listConfiguredModels,
    remediationForProviderStatus,
} from "../src/ai/providers.js";

test("diagnostics list all six providers with secret-free activation guidance", () => {
    const env = { GROQ_API_KEY: "gsk-super-secret-value" };
    const diagnostics = getAIDiagnostics({ env });
    const serialized = JSON.stringify(diagnostics);

    assert.equal(diagnostics.secretsExposed, false);
    assert.equal(diagnostics.providers.length, 6);
    assert.deepEqual(diagnostics.configuredProviders, ["groq"]);
    assert.equal(diagnostics.unavailableProviders.length, 5);
    assert.ok(!serialized.includes("gsk-super-secret-value"), "diagnostics must never expose credential values");

    for (const entry of diagnostics.providers) {
        assert.equal(typeof entry.envKey, "string");
        assert.equal(entry.activation.envFile, "backend/.env");
        assert.equal(entry.activation.restartRequired, true);
        assert.ok(Array.isArray(entry.models) && entry.models.length > 0);
    }

    const groq = diagnostics.providers.find((p) => p.provider === "groq");
    assert.equal(groq.configured, true);
    assert.equal(groq.remediation, null, "a configured provider needs no activation guidance");

    const deepseek = diagnostics.providers.find((p) => p.provider === "deepseek");
    assert.equal(deepseek.configured, false);
    assert.match(deepseek.remediation, /DEEPSEEK_API_KEY/);
    assert.match(deepseek.remediation, /backend\/\.env/);

    assert.ok(Array.isArray(diagnostics.activation.steps) && diagnostics.activation.steps.length >= 2);
    assert.ok(diagnostics.activation.steps.some((step) => step.includes("backend/.env")));
});

test("diagnostics fallback summary only offers configured providers and respects policy order", () => {
    const env = { OPENAI_API_KEY: "sk-test", GROQ_API_KEY: "gsk-test" };
    const diagnostics = getAIDiagnostics({ env });

    assert.equal(diagnostics.fallback.enabled, true);
    assert.equal(diagnostics.fallback.maxAttempts, 3);
    assert.deepEqual(diagnostics.fallback.providerIds, ["groq", "gemini", "openai", "deepseek", "openrouter", "anthropic"]);
    assert.deepEqual(diagnostics.fallback.effectiveOrder, ["groq", "openai"]);
    assert.ok(diagnostics.fallback.retryableCodes.includes("provider_error"));
    assert.ok(!diagnostics.fallback.retryableCodes.includes("provider_auth_error"));

    const disabled = getAIDiagnostics({
        env,
        fallbackPolicy: { enabled: false, providerIds: ["groq"], maxAttempts: 1, retryableCodes: [] },
    });
    assert.equal(disabled.fallback.enabled, false);
    assert.deepEqual(disabled.fallback.effectiveOrder, []);
});

test("remediation covers every provider status and never suggests a code rewrite", () => {
    const statuses = [
        "not_configured",
        "authentication_error",
        "permission_error",
        "billing_or_quota",
        "rate_limited",
        "model_unavailable",
        "provider_error",
        "provider_request_error",
        "timeout",
        "network_error",
        "unavailable",
    ];
    for (const status of statuses) {
        const text = remediationForProviderStatus("openai", status);
        assert.equal(typeof text, "string", `expected remediation for ${status}`);
        assert.match(text, /OPENAI_API_KEY/);
        assert.match(text, /no code change|backend\/\.env|provider|check/i);
    }
    assert.equal(remediationForProviderStatus("openai", "available"), null);

    const anthropicAuth = remediationForProviderStatus("anthropic", "authentication_error");
    assert.match(anthropicAuth, /ANTHROPIC_WORKSPACE_ID/);

    const activation = getProviderActivation("anthropic");
    assert.equal(activation.envKey, "ANTHROPIC_API_KEY");
    assert.deepEqual(activation.optionalEnvKeys, ["ANTHROPIC_WORKSPACE_ID"]);
});

test("models listing carries activation metadata and no credential values", () => {
    const env = { OPENAI_API_KEY: "sk-never-print-this" };
    const list = listConfiguredModels(env);
    assert.ok(!JSON.stringify(list).includes("sk-never-print-this"));
    const openai = list.find((p) => p.provider === "openai");
    assert.equal(openai.activation.envKey, "OPENAI_API_KEY");
    assert.equal(openai.remediation, null);
    const gemini = list.find((p) => p.provider === "gemini");
    assert.match(gemini.remediation, /GEMINI_API_KEY/);
});

test("provider check results are decorated with activation guidance without leaking keys", async () => {
    const env = { OPENAI_API_KEY: "sk-leak-check-value" };
    const fakeFetch = async () => new Response(JSON.stringify({ error: { message: "bad key" } }), {
        status: 401,
        headers: { "content-type": "application/json" },
    });
    const results = await checkConfiguredModels({ env, fetchImpl: fakeFetch });
    const serialized = JSON.stringify(results);
    assert.ok(!serialized.includes("sk-leak-check-value"));

    const openai = results.find((r) => r.provider === "openai");
    assert.equal(openai.status, "authentication_error");
    assert.equal(openai.activation.envKey, "OPENAI_API_KEY");
    assert.match(openai.remediation, /OPENAI_API_KEY/);
    assert.match(openai.remediation, /backend\/\.env/);

    const groq = results.find((r) => r.provider === "groq");
    assert.equal(groq.status, "not_configured");
    assert.match(groq.remediation, /GROQ_API_KEY/);
});
