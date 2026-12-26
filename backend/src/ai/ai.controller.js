import { validateAIRequest } from "./ai.validation.js";
import { checkConfiguredModels, estimateTokens, getModel, getProvider, listConfiguredModels } from "./providers.js";
import { getAIDiagnostics } from "./ai.diagnostics.js";

/** Extract total tokens from the provider-specific usage shapes we receive. */
function usageTotalTokens(usage) {
    if (!usage || typeof usage !== "object") return null;
    if (Number.isFinite(usage.total_tokens)) return usage.total_tokens;
    if (Number.isFinite(usage.totalTokenCount)) return usage.totalTokenCount;
    const input = usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount;
    const output = usage.completion_tokens ?? usage.output_tokens ?? usage.candidatesTokenCount;
    if (Number.isFinite(input) && Number.isFinite(output)) return input + output;
    return null;
}

/** Map a normalized AI error to a safe, user-facing message (no upstream bodies). */
function safeAIMessage(error) {
    if (error?.code === "provider_error" && error?.providerStatus === 402) {
        return "The AI provider reports a billing or quota restriction.";
    }
    switch (error?.code) {
        case "provider_auth_error":
            return "The configured AI provider rejected its server credential or account access.";
        case "provider_request_error":
            return "The selected AI provider rejected the request.";
        case "billing_or_quota":
            return "The AI provider reports a billing or quota restriction.";
        case "rate_limited":
            return "The AI provider is rate limited. Please try again shortly.";
        case "context_too_large":
            return "The request is too large for the selected model.";
        case "not_configured":
            return "AI provider is not configured.";
        default:
            return "The AI service is temporarily unavailable. Please try again shortly.";
    }
}

export class AIController {
    constructor(aiService, conversationService = null, { modelChecker = checkConfiguredModels } = {}) {
        this.aiService = aiService;
        this.conversationService = conversationService;
        this.modelChecker = modelChecker;
        this.listConversations = this.listConversations.bind(this);
        this.createConversation = this.createConversation.bind(this);
        this.getMessages = this.getMessages.bind(this);
        this.deleteConversation = this.deleteConversation.bind(this);
        this.streamGenerate = this.streamGenerate.bind(this);
        this.checkModels = this.checkModels.bind(this);
        this.diagnostics = this.diagnostics.bind(this);
    }

    models = (_req, res) => {
        return res.status(200).json({ providers: listConfiguredModels() });
    };

    // Secret-free, no-network configuration diagnostics + activation guidance.
    diagnostics = (_req, res) => {
        return res.status(200).json(getAIDiagnostics({ fallbackPolicy: this.aiService?.fallbackPolicy }));
    };

    async checkModels(_req, res) {
        const providers = await this.modelChecker();
        return res.status(200).json({ providers });
    }

    generate = async (req, res) => {
        const validation = validateAIRequest(req.body);
        if (validation.error) {
            return res.status(400).json({ message: validation.error });
        }

        try {
            const result = await this.aiService.generate(validation.data);
            return res.status(200).json(result);
        } catch (error) {
            console.error("AI request failed.", {
                name: error instanceof Error ? error.name : "UnknownError",
                status: error?.status,
                providerStatus: error?.providerStatus,
                code: error?.code,
            });
            return res.status(error?.status === 429 ? 429 : error?.status === 502 ? 502 : error?.status === 402 ? 402 : 503).json({
                message: safeAIMessage(error),
                code: typeof error?.code === "string" ? error.code : "provider_unavailable",
            });
        }
    };

    // ---- Persistent conversations (ownership enforced via req.user.id) ----
    async listConversations(req, res) {
        if (!this.conversationService) return res.status(501).json({ message: "Conversations are not available." });
        const rawLimit = Number.parseInt(req.query.limit, 10);
        const rawOffset = Number.parseInt(req.query.offset, 10);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 30;
        const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
        const { rows, total } = await this.conversationService.list(req.user.id, { limit, offset });
        return res.status(200).json({ conversations: rows, total, limit, offset });
    }

    async createConversation(req, res) {
        if (!this.conversationService) return res.status(501).json({ message: "Conversations are not available." });
        const { mode, model, provider, title } = req.body ?? {};
        if (mode !== undefined && !["chat", "caption", "rewrite", "summarize"].includes(mode)) {
            return res.status(400).json({ message: "Invalid mode." });
        }
        // Blank/omitted provider+model mean "automatic selection"; any explicit
        // selection must be a registered provider/model pair.
        const cleanProvider = typeof provider === "string" && provider.trim() ? provider.trim() : null;
        const cleanModel = typeof model === "string" && model.trim() ? model.trim() : null;
        if (cleanProvider && !cleanModel) {
            return res.status(400).json({ message: "A model is required for the selected provider." });
        }
        if (!cleanProvider && cleanModel) {
            return res.status(400).json({ message: "A provider is required when a model is selected." });
        }
        if (cleanProvider) {
            const providerDefinition = getProvider(cleanProvider);
            if (!providerDefinition) return res.status(400).json({ message: "Unknown AI provider." });
            if (!getModel(providerDefinition, cleanModel)) return res.status(400).json({ message: "Unknown model for provider." });
        }
        const conversation = await this.conversationService.create(req.user.id, {
            mode,
            model: cleanModel,
            provider: cleanProvider,
            title,
        });
        return res.status(201).json({ conversation });
    }

    async getMessages(req, res) {
        if (!this.conversationService) return res.status(501).json({ message: "Conversations are not available." });
        const result = await this.conversationService.listMessages(req.user.id, req.params.id);
        if (!result) return res.status(404).json({ message: "Conversation not found." });
        return res.status(200).json({ conversation: result.conversation, messages: result.messages });
    }

    async deleteConversation(req, res) {
        if (!this.conversationService) return res.status(501).json({ message: "Conversations are not available." });
        const deleted = await this.conversationService.delete(req.user.id, req.params.id);
        if (!deleted) return res.status(404).json({ message: "Conversation not found." });
        return res.status(200).json({ deleted: true });
    }

    // ---- Streaming generate (SSE) ----
    async streamGenerate(req, res) {
        const validation = validateAIRequest(req.body);
        if (validation.error) return res.status(400).json({ message: validation.error });
        const userId = req.user.id;
        const conversationId = req.body?.conversationId;
        const latestUserMessage = validation.data.messages?.at(-1)?.content ?? validation.data.prompt ?? "";
        if (conversationId && !(await this.conversationService?.findOwned(userId, conversationId))) {
            return res.status(404).json({ message: "Conversation not found." });
        }
        const abortController = new AbortController();
        const timeout = setTimeout(() => abortController.abort(), 30000);
        timeout.unref?.();
        const onAborted = () => abortController.abort();
        const onClosed = () => { if (!res.writableEnded) abortController.abort(); };
        req.once("aborted", onAborted);
        res.once("close", onClosed);
        res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
        });
        res.flushHeaders?.();
        let full = "";
        // Persist the user message BEFORE streaming so a failed or abandoned
        // stream never leaves an empty conversation. Regenerating resends the
        // same latest user message; skip a duplicate row in that case.
        const persistUserMessage = async () => {
            if (!this.conversationService || !conversationId) return;
            try {
                const content = String(latestUserMessage).slice(0, 32000);
                const lastUser = typeof this.conversationService.findLastUserMessage === "function"
                    ? await this.conversationService.findLastUserMessage(userId, conversationId)
                    : null;
                       if (lastUser && lastUser.content === content) return;
                       await this.conversationService.appendMessage(userId, conversationId, { role: "user", content, tokenCount: estimateTokens(content) });
            } catch (persistError) {
                console.error("AI conversation user message persistence failed.", { name: persistError?.name, code: persistError?.code });
            }
        };
        // Persist the assistant output after the stream settles: full on
        // success, partial if the stream was cut mid-way, never when empty.
        let finalUsage = null;
        const persistAssistantMessage = async () => {
            if (!this.conversationService || !conversationId || !full.trim()) return;
            try {
                const tokenCount = usageTotalTokens(finalUsage) ?? estimateTokens(full);
                await this.conversationService.appendMessage(userId, conversationId, { role: "assistant", content: full, tokenCount });
            } catch (persistError) {
                console.error("AI conversation assistant message persistence failed.", { name: persistError?.name, code: persistError?.code });
            }
        };
        try {
            await persistUserMessage();
            const result = await this.aiService.streamGenerate({
         ...validation.data,
                signal: abortController.signal,
                onChunk: (text) => { full += text; if (!res.destroyed) res.write(`data: ${JSON.stringify({ delta: text })}\n\n`); },
            });
            finalUsage = result.usage ?? null;
            await persistAssistantMessage();
            if (!res.destroyed) {
                res.write(`data: ${JSON.stringify({ done: true, source: result.source, model: result.model, usage: result.usage ?? null, fallback: result.fallback ?? null })}\n\n`);
                res.end();
            }
        } catch (error) {
            if (abortController.signal.aborted || res.destroyed) {
                await persistAssistantMessage();
                if (!res.destroyed && !res.writableEnded) res.end();
                return;
            }
            console.error("AI stream failed.", {
                name: error instanceof Error ? error.name : "UnknownError",
                status: error?.status,
                providerStatus: error?.providerStatus,
                code: error?.code,
            });
            // Persist whatever partial text was streamed before reporting the error.
            await persistAssistantMessage();
            res.write(`data: ${JSON.stringify({ error: safeAIMessage(error), code: error?.code ?? "provider_unavailable" })}\n\n`);
            res.end();
        } finally {
            clearTimeout(timeout);
            req.removeListener("aborted", onAborted);
            res.removeListener("close", onClosed);
        }
    }
}

