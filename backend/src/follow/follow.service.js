export class FollowService {
    constructor(userModel, followModel, SAFE_USER, blockModel = null) {
        this.userModel = userModel;
        this.followModel = followModel;
        this.blockModel = blockModel;

        this.SAFE_USER = SAFE_USER;
    }

    async getAllRequests(to, approved = 0) {
        return await this.followModel.findAll({
            where: {
                to,
                approved,
            },
            include: {
                model: this.userModel,
                as: "sender",
                attributes: this.SAFE_USER,
            },
            attributes: ["id"],
        });
    }


    /** True if either user has blocked the other (server-enforced restriction). */
    async isBlockedEitherWay(a, b) {
        if (!this.blockModel) return false;
        const { Op } = await import("sequelize");
        const found = await this.blockModel.findOne({
            where: { [Op.or]: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] },
        });
        return Boolean(found);
    }

    async getUser(id) {
        return await this.userModel.findByPk(id, {
            attributes: this.SAFE_USER,
        });
    }

    async getRequest(from, to) {
        return await this.followModel.findOne({ where: { from, to } });
    }

    async getRequestById(id) {
        return await this.followModel.findByPk(id);
    }

    async createRequest(from, to, approved, requested) {
        return await this.followModel.create({
            from,
            to,
            approved,
            requested,
        });
    }

    async updateRequest(id, updates) {
        const request = await this.followModel.findByPk(id);
        if (request) {
            return await request.update(updates);
        }
        return null;
    }

    async deleteRequest(id) {
        const request = await this.followModel.findByPk(id);
        if (request) {
            return await request.destroy();
        }
        return null;
    }

    async unfollow(from, to) {
        const found = await this.followModel.findOne({ where: { from, to } });
        if (!found) return null;
        await found.destroy();
        return found;
    }

    async getFollowers(to) {
        return await this.followModel.findAll({
            where: { to, approved: true },
            include: { model: this.userModel, as: "sender", attributes: this.SAFE_USER },
            attributes: ["id", "from", "createdAt"],
        });
    }

    async getFollowing(from) {
        return await this.followModel.findAll({
            where: { from, approved: true },
            include: { model: this.userModel, as: "receiver", attributes: this.SAFE_USER },
            attributes: ["id", "to", "createdAt"],
        });
    }

    async getFollowerCount(to) {
        return await this.followModel.count({ where: { to, approved: true } });
    }

    async getFollowingCount(from) {
        return await this.followModel.count({ where: { from, approved: true } });
    }

    async getFollowStatus(from, to) {
        const found = await this.followModel.findOne({ where: { from, to } });
        if (!found) return "none";
        return found.approved ? "following" : "pending";
    }
}
