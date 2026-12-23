/**
 * Notification REST handlers (Phase 4). The recipient is always req.user.id
 * (resolved server-side from the verified Supabase token).
 */
export class NotificationController {
    constructor(service) {
        this.service = service;
        this.list = this.list.bind(this);
        this.unreadCount = this.unreadCount.bind(this);
        this.markRead = this.markRead.bind(this);
        this.markAllRead = this.markAllRead.bind(this);
        this.remove = this.remove.bind(this);
    }

    async list(req, res) {
        const rawLimit = Number.parseInt(req.query.limit, 10);
        const rawOffset = Number.parseInt(req.query.offset, 10);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 20;
        const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
        const { rows, total } = await this.service.list(req.user.id, { limit, offset });
        const notifications = rows.map((r) => ({
            ...r.toJSON(),
            actor: r.actor ? r.actor.toJSON() : null,
        }));
        return res.status(200).send({ notifications, limit, offset, total });
    }

    async unreadCount(req, res) {
        const count = await this.service.unreadCount(req.user.id);
        return res.status(200).send({ unread: count });
    }

    async markRead(req, res) {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) return res.status(400).send({ message: "Invalid notification id." });
        const row = await this.service.markRead(req.user.id, id);
        if (!row) return res.status(404).send({ message: "Notification not found." });
        return res.status(200).send({ read: true });
    }

    async markAllRead(req, res) {
        const affected = await this.service.markAllRead(req.user.id);
        return res.status(200).send({ read: true, affected });
    }

    async remove(req, res) {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) return res.status(400).send({ message: "Invalid notification id." });
        const removed = await this.service.deleteOne(req.user.id, id);
        if (!removed) return res.status(404).send({ message: "Notification not found." });
        return res.status(200).send({ removed: true });
    }
}
