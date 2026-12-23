import { Op } from "sequelize";

/**
 * Persistent notification service (Phase 4).
 *
 * Rules:
 * - Never notify a user about their own action.
 * - Deduplicate repeatable events on (userId, type, actorId, entityId) so
 *   toggling a like does not flood the recipient.
 * - All reads are scoped to the authenticated recipient's own userId.
 */
export class NotificationService {
    constructor(notificationModel, userModel, SAFE_USER) {
        this.notificationModel = notificationModel;
        this.userModel = userModel;
        this.SAFE_USER = SAFE_USER;
    }

    async create({ userId, actorId = null, type, entityType = null, entityId = null, text = null }) {
        if (!userId || !type) return null;
        if (actorId !== null && actorId === userId) return null; // never self-notify
        // Dedupe: an unread/recent identical event exists.
        if (actorId !== null && entityType && entityId !== null) {
            const existing = await this.notificationModel.findOne({
                where: { userId, actorId, type, entityType, entityId: String(entityId), readAt: null },
            });
            if (existing) return existing;
        }
        return await this.notificationModel.create({
            userId,
            actorId,
            type,
            entityType,
            entityId: entityId !== null ? String(entityId) : null,
            text: text ? String(text).slice(0, 500) : null,
        });
    }

    async list(userId, { limit = 20, offset = 0 } = {}) {
        const [rows, total] = await Promise.all([
            this.notificationModel.findAll({
                where: { userId },
                order: [["createdAt", "DESC"]],
                limit,
                offset,
                include: [{ model: this.userModel, as: "actor", attributes: this.SAFE_USER, required: false }],
            }),
            this.notificationModel.count({ where: { userId } }),
        ]);
        return { rows, total };
    }

    async unreadCount(userId) {
        return await this.notificationModel.count({ where: { userId, readAt: null } });
    }

    async markRead(userId, id) {
        const row = await this.notificationModel.findOne({ where: { id, userId } });
        if (!row) return null;
        if (!row.readAt) await row.update({ readAt: new Date() });
        return row;
    }

    async markAllRead(userId) {
        const [affected] = await this.notificationModel.update(
            { readAt: new Date() },
            { where: { userId, readAt: null } },
        );
        return affected;
    }

    async deleteOne(userId, id) {
        const row = await this.notificationModel.findOne({ where: { id, userId } });
        if (!row) return false;
        await row.destroy();
        return true;
    }
}
