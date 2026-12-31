import { getProvider, getModel } from "./providers.js";

const modes = new Set(["chat", "caption", "rewrite", "summarize"]);
const tones = new Set(["professional", "casual", "funny", "inspirational", "formal"]);
const maxMessageCount = 20;
// Must match the persisted message cap (32,000 chars) so a long assistant reply
// can be re-sent when the user continues the conversation.
const maxMessageLength = 32000;
const maxPromptLength = 8000;
const maxHistoryLength = maxMessageCount * maxMessageLength;

/**
 * Resolve an optional provider/model selection. A provider requires an explicit
 * registered model (never silently fall back to another provider); a model
 * without a provider is ignored so untrusted client model fields cannot pick
 * an engine on their own.
 */
function resolveProviderSelection(body) {
    const rawProvider = body.provider;
    const rawModel = body.model;
    if (rawProvider === undefined || rawProvider === null || rawProvider === "") {
        return {};
    }
    if (typeof rawProvider !== "string") {
        return { error: "provider and model must be strings." };
    }
    if (typeof rawModel !== "string" || rawModel.trim().length === 0) {
        return { error: "A model is required for the selected provider." };
    }
    const provider = getProvider(rawProvider);
    if (!provider) return { error: "Unknown AI provider." };
    if (!getModel(provider, rawModel)) return { error: "Unknown model for provider." };
    return { provider: rawProvider, model: rawModel };
}

export function validateAIRequest(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        return { error: "A request body is required." };
    }

    const mode = body.mode ?? "chat";
    const tone = body.tone ?? "professional";
    if (typeof mode !== "string" || !modes.has(mode)) {
        return { error: "Unsupported AI mode." };
    }
    if (typeof tone !== "string" || !tones.has(tone)) {
        return { error: "Unsupported tone." };
    }

    if (body.messages !== undefined) {
        if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > maxMessageCount) {
            return { error: `Messages must contain between 1 and ${maxMessageCount} entries.` };
        }

        let historyLength = 0;
        const messages = [];
        for (const message of body.messages) {
            if (
                !message ||
                typeof message !== "object" ||
                (message.role !== "user" && message.role !== "assistant") ||
                typeof message.content !== "string" ||
                !message.content.trim() ||
                message.content.length > maxMessageLength
            ) {
                return { error: "Each message must have a supported role and non-empty content under 32,000 characters." };
            }

            historyLength += message.content.length;
            if (historyLength > maxHistoryLength) {
                return { error: "Conversation history is too large." };
            }
            messages.push({ role: message.role, content: message.content });
        }

        if (messages.at(-1)?.role !== "user") {
            return { error: "The latest conversation message must be from the user." };
        }

        const selection = resolveProviderSelection(body);
        if (selection.error) return { error: selection.error };
        return { data: { messages, mode, tone, ...selection } };
    }

    if (
        typeof body.prompt !== "string" ||
        !body.prompt.trim() ||
        body.prompt.length > maxPromptLength
    ) {
        return { error: `Prompt must be non-empty and no longer than ${maxPromptLength} characters.` };
    }

    const selection = resolveProviderSelection(body);
    if (selection.error) return { error: selection.error };
    return { data: { prompt: body.prompt, mode, tone, ...selection } };
}
