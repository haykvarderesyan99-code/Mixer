import { getProvider, getModel } from "./providers.js";

const modes = new Set(["chat", "caption", "rewrite", "summarize"]);
const tones = new Set(["professional", "casual", "funny", "inspirational", "formal"]);
const maxMessageCount = 20;
const maxMessageLength = 4000;
const maxPromptLength = 8000;
const maxHistoryLength = 32000;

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
                return { error: "Each message must have a supported role and non-empty content under 4,000 characters." };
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

        let provider;
        let model;
        if (body.provider !== undefined && body.model !== undefined) {
            if (typeof body.provider !== "string" || typeof body.model !== "string") {
                return { error: "provider and model must be strings." };
            }
            const p = getProvider(body.provider);
            if (!p) return { error: "Unknown AI provider." };
            if (!getModel(p, body.model)) return { error: "Unknown model for provider." };
            provider = body.provider;
            model = body.model;
        }
        return { data: { messages, mode, tone, ...(provider ? { provider, model } : {}) } };
    }

    if (
        typeof body.prompt !== "string" ||
        !body.prompt.trim() ||
        body.prompt.length > maxPromptLength
    ) {
        return { error: `Prompt must be non-empty and no longer than ${maxPromptLength} characters.` };
    }

    let provider;
    let model;
    if (body.provider !== undefined && body.model !== undefined) {
        if (typeof body.provider !== "string" || typeof body.model !== "string") {
            return { error: "provider and model must be strings." };
        }
        const p = getProvider(body.provider);
        if (!p) return { error: "Unknown AI provider." };
        if (!getModel(p, body.model)) return { error: "Unknown model for provider." };
        provider = body.provider;
        model = body.model;
    }
    return { data: { prompt: body.prompt, mode, tone, ...(provider ? { provider, model } : {}) } };
}
