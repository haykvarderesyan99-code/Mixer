import { validateAIRequest } from "./ai.validation.js";
import { listConfiguredModels } from "./providers.js";

export class AIController {
    constructor(aiService, conversationService = null) {
        this.aiService = aiService;
        this.conversationService = conversationService;
        this.listConversations = this.listConversations.bind(this);
        this.createConversation = this.createConversation.bind(this);
        this.getMessages = this.getMessages.bind(this);
        this.deleteConversation = this.deleteConversation.bind(this);
        this.streamGenerate = this.streamGenerate.bind(this);
    }

    models = (req, res) => {
        return res.status(200).json({ providers: listConfiguredModels() });
    };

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
            });
            return res.status(error?.status === 503 ? 503 : 502).json({
                message: "The AI service is temporarily unavailable. Please try again shortly.",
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
        const conversation = await this.conversationService.create(req.user.id, { mode, model, provider, title });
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
        try {
            const result = await this.aiService.streamGenerate({
                ...validation.data,
                signal: abortController.signal,
                onChunk: (text) => { full += text; if (!res.destroyed) res.write(`data: ${JSON.stringify({ delta: text })}\n\n`); },
            });
            if (this.conversationService && conversationId) {
                await this.conversationService.appendMessage(userId, conversationId, { role: "user", content: latestUserMessage });
                await this.conversationService.appendMessage(userId, conversationId, { role: "assistant", content: full });
            }
            if (!res.destroyed) {
                res.write(`data: ${JSON.stringify({ done: true, source: result.source, model: result.model })}\n\n`);
                res.end();
            }
        } catch (error) {
            if (abortController.signal.aborted || res.destroyed) {
                if (!res.destroyed && !res.writableEnded) res.end();
                return;
            }
            console.error("AI stream failed.", { name: error instanceof Error ? error.name : "UnknownError", status: error?.status });
            res.write(`data: ${JSON.stringify({ error: "The AI service is temporarily unavailable." })}\n\n`);
            res.end();
        } finally {
            clearTimeout(timeout);
            req.removeListener("aborted", onAborted);
            res.removeListener("close", onClosed);
        }
    }
}

