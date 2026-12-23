/**
 * Blocking REST handlers (Phase 3B).
 * The acting user is always req.user.id (server-derived from the verified
 * Supabase token); client-supplied identities are never trusted.
 */
export class BlockController {
    constructor(blockService, userModel) {
        this.blockService = blockService;
        this.userModel = userModel;
        this.block = this.block.bind(this);
        this.unblock = this.unblock.bind(this);
        this.getBlocked = this.getBlocked.bind(this);
    }

    async block(req, res) {
        const blockerId = req.user.id;
        const blockedId = Number(req.params.id);
        if (!Number.isInteger(blockedId) || blockedId <= 0) {
            return res.status(400).send({ message: "Invalid user id." });
        }
        if (blockerId === blockedId) {
            return res.status(400).send({ message: "You cannot block yourself." });
        }
        const target = await this.userModel.findByPk(blockedId, { attributes: ["id"] });
        if (!target) return res.status(404).send({ message: "User not found." });

        await this.blockService.block(blockerId, blockedId);
        // Blocking removes incompatible follow relationships in both directions.
        await this.blockService.removeIncompatibleRelationships(blockerId, blockedId);
        return res.status(200).send({ blocked: true });
    }

    async unblock(req, res) {
        const blockerId = req.user.id;
        const blockedId = Number(req.params.id);
        if (!Number.isInteger(blockedId) || blockedId <= 0) {
            return res.status(400).send({ message: "Invalid user id." });
        }
        // Idempotent: removing a non-existent block still returns success.
        await this.blockService.unblock(blockerId, blockedId);
        return res.status(200).send({ blocked: false });
    }

    async getBlocked(req, res) {
        const rows = await this.blockService.getBlockedUsers(req.user.id);
        const blocked = rows.map((r) => ({
            id: r.id,
            blockedId: r.blockedId,
            user: r.blocked ? r.blocked.toJSON() : null,
        }));
        return res.status(200).send({ blocked });
    }
}
