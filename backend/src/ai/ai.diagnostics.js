import {
    PROVIDERS,
    getModelCapabilities,
    getProviderActivation,
    getProviderCapabilities,
    isProviderConfigured,
    remediationForProviderStatus,
} from "./providers.js";
import { buildFallbackPolicy } from "./ai.service.js";

/**
 * Secret-free configuration diagnostics for Hyperversa.
 *
 * This endpoint performs NO upstream network calls and never reads or returns
 * credential values — it reports only whether each provider's env var is
 * present, what is registered, and exactly what to change to activate a
 * provider. Adding a valid credential to backend/.env and restarting the
 * backend is sufficient: the registry reads credentials at request time, so no
 * code or architecture change is needed to bring a provider online.
 */
export function getAIDiagnostics({ env = process.env, fallbackPolicy = buildFallbackPolicy(env) } = {}) {
    const providers = Object.values(PROVIDERS).map((provider) => {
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
            models: (provider.models ?? []).map((model) => ({
                id: model.id,
                label: model.label ?? model.id,
                capabilities: getModelCapabilities(provider.id, model.id),
            })),
        };
    });

    const configuredIds = providers.filter((p) => p.configured).map((p) => p.provider);
    const unavailable = providers
        .filter((p) => !p.configured)
        .map((p) => ({
            provider: p.provider,
            label: p.label,
            status: p.status,
            envKey: p.envKey,
            remediation: p.remediation,
        }));

    const effectiveOrder = fallbackPolicy?.enabled
        ? fallbackPolicy.providerIds.filter((id) => configuredIds.includes(id))
        : [];

    return {
        generatedAt: new Date().toISOString(),
        secretsExposed: false,
        providers,
        configuredProviders: configuredIds,
        unavailableProviders: unavailable,
        fallback: {
            enabled: fallbackPolicy?.enabled === true,
            providerIds: fallbackPolicy?.providerIds ?? [],
            maxAttempts: fallbackPolicy?.maxAttempts ?? 1,
            retryableCodes: fallbackPolicy?.retryableCodes ?? [],
            effectiveOrder,
            note: "Fallback only occurs on retryable failures (network, timeout, provider_error) before any output is streamed. Authentication, billing/quota, rate limit, context-too-large, validation and user-cancellation errors are never retried. Each fallback attempt may create an additional billable provider request.",
        },
        activation: {
            steps: [
                "Add or replace the provider's env var (see each provider's envKey) in backend/.env.",
                "Restart the backend process so the new environment is loaded.",
                "Re-run GET /ai/models/check to confirm the provider reports 'available'.",
            ],
            note: "No code or architecture change is required to activate a provider once a valid credential is configured.",
        },
    };
}
