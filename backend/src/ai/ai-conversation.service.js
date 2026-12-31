/**
 * Persistent AI conversation service (Phase 3 · AI conversations).
 *
 * All operations are scoped to the authenticated user's Supabase UUID. A
 * caller can only ever read/write their own conversations and messages; any
 * cross-user access returns null/throws so the route layer can 404.
 */
export class AIConversationService {
    constructor(conversationModel, messageModel, { titleMaxChars = 60 } = {}) {
        this.conversationModel = conversationModel;
        this.messageModel = messageModel;
        this.titleMaxChars = titleMaxChars;
    }

    async list(userId, { limit = 30, offset = 0 } = {}) {
        const [rows, total] = await Promise.all([
            this.conversationModel.findAll({
                where: { userId },
                order: [["updatedAt", "DESC"]],
                limit,
                offset,
                attributes: ["id", "title", "mode", "model", "provider", "createdAt", "updatedAt"],
            }),
            this.conversationModel.count({ where: { userId } }),
        ]);
        return { rows, total };
    }

    async create(userId, { mode = "chat", model = null, provider = null, title = null } = {}) {
        const safeTitle = typeof title === "string" && title.trim()
            ? title.trim().slice(0, this.titleMaxChars)
            : null;
        // Blank strings (e.g. the frontend's "automatic" selection) are stored
        // as null rather than empty provider/model values.
        const safeProvider = typeof provider === "string" && provider.trim() ? provider.trim() : null;
        const safeModel = typeof model === "string" && model.trim() ? model.trim() : null;
        return await this.conversationModel.create({
            userId,
            mode,
            model: safeModel,
            provider: safeProvider,
            title: safeTitle,
        });
    }

    /** Resolve a conversation only if it belongs to `userId`. */
    async findOwned(userId, id) {
        const numericId = Number(id);
        if (!Number.isInteger(numericId) || numericId <= 0) return null;
        return await this.conversationModel.findOne({ where: { id: numericId, userId } });
    }

    async listMessages(userId, conversationId, { limit = 200 } = {}) {
        const conversation = await this.findOwned(userId, conversationId);
        if (!conversation) return null;
        const messages = await this.messageModel.findAll({
            where: { conversationId: conversation.id },
            order: [["createdAt", "ASC"], ["id", "ASC"]],
            limit,
            attributes: ["id", "role", "content", "tokenCount", "createdAt"],
        });
        return { conversation, messages };
    }

    /** Latest stored user message for this owned conversation (regenerate dedupe). */
    async findLastUserMessage(userId, conversationId) {
        const conversation = await this.findOwned(userId, conversationId);
        if (!conversation) return null;
        return await this.messageModel.findOne({
            where: { conversationId: conversation.id, role: "user" },
            order: [["createdAt", "DESC"], ["id", "DESC"]],
            attributes: ["id", "role", "content"],
        });
    }

    async appendMessage(userId, conversationId, { role, content, tokenCount = null }) {
        const conversation = await this.findOwned(userId, conversationId);
        if (!conversation) return null;
        const message = await this.messageModel.create({
            conversationId: conversation.id,
            role,
            content: String(content).slice(0, 32000),
            tokenCount,
        });
        // Touch updated_at so the sidebar reorders by recent activity.
        await conversation.update({ updatedAt: new Date() });
        return message;
    }

    /**
     * Delete a conversation only if owned by `userId`. Cascades to messages
     * via the model association (onDelete: CASCADE).
     */
    async delete(userId, id) {
        const conversation = await this.findOwned(userId, id);
        if (!conversation) return false;
        await this.messageModel.destroy({ where: { conversationId: conversation.id } });
        await conversation.destroy();
        return true;
    }
}