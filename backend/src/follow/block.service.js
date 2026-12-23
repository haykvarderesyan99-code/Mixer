import { Op } from "sequelize";

/**
 * Server-enforced blocking relationships (Phase 3B).
 * A block is directional: blockerId blocked blockedId. For interaction rules,
 * any block in either direction is treated as mutual restriction.
 */
export class BlockService {
    constructor(blockModel, followModel, userModel, SAFE_USER) {
        this.blockModel = blockModel;
        this.followModel = followModel;
        this.userModel = userModel;
        this.SAFE_USER = SAFE_USER;
    }

    /** True if either user has blocked the other. */
    async isBlockedEitherWay(a, b) {
        const found = await this.blockModel.findOne({
            where: {
                [Op.or]: [
                    { blockerId: a, blockedId: b },
                    { blockerId: b, blockedId: a },
                ],
            },
        });
        return Boolean(found);
    }

    async hasBlocked(blockerId, blockedId) {
        const found = await this.blockModel.findOne({ where: { blockerId, blockedId } });
        return Boolean(found);
    }

    async block(blockerId, blockedId) {
        const existing = await this.blockModel.findOne({ where: { blockerId, blockedId } });
        if (existing) return existing;
        try {
            return await this.blockModel.create({ blockerId, blockedId });
        } catch (error) {
            if (error?.name === "SequelizeUniqueConstraintError") {
                return await this.blockModel.findOne({ where: { blockerId, blockedId } });
            }
            throw error;
        }
    }

    async unblock(blockerId, blockedId) {
        const existing = await this.blockModel.findOne({ where: { blockerId, blockedId } });
        if (!existing) return false;
        await existing.destroy();
        return true;
    }

    async getBlockedUsers(blockerId) {
        return await this.blockModel.findAll({
            where: { blockerId },
            order: [["createdAt", "DESC"]],
            include: [{ model: this.userModel, as: "blocked", attributes: this.SAFE_USER }],
        });
    }

    /**
     * Blocking removes incompatible follow relationships in both directions,
     * and rejects pending follow requests. Called after a block is created.
     */
    async removeIncompatibleRelationships(blockerId, blockedId) {
        if (!this.followModel) return;
        await this.followModel.destroy({
            where: { from: blockerId, to: blockedId },
        });
        await this.followModel.destroy({
            where: { from: blockedId, to: blockerId },
        });
    }
}
