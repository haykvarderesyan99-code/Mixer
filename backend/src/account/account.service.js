export class AccountService {
    constructor(
        userModel,
        followModel,
        postModel,
        commentModel,
        postReactionModel,
        bcryptService,
        chatService,
        sequelize,
        Op,
        SAFE_USER,
        blockModel = null
    ) {
        this.userModel = userModel;
        this.followModel = followModel;
        this.postModel = postModel;
        this.commentModel = commentModel;
        this.postReactionModel = postReactionModel;
        this.bcryptService = bcryptService;
        this.chatService = chatService;
        this.sequelize = sequelize;
        this.Op = Op;
        this.SAFE_USER = SAFE_USER;
        this.blockModel = blockModel;

        this.deleteUserAccount = this.deleteUserAccount.bind(this);
    }

    /**
     * Public profile lookup with authorization applied in the data-access path.
     *
     * Step 1 loads only the minimal target row (no posts, comments, reactions,
     * followers or followings). Step 2 decides visibility from block and
     * approved-follow state. Only an authorized viewer triggers the relation
     * loads, so private data for unauthorized viewers is never fetched.
     *
     * Returns { user, visibility } where visibility is one of:
     *   "unavailable"  — unknown, deleted, suspended, or blocked (caller returns 404)
     *   "restricted"   — private account, viewer not an approved follower
     *   "full"         — public account, self, or approved follower
     */
    async findPublicProfile(username, viewerId = null) {
        const target = await this.userModel.findOne({
            where: { username },
            attributes: ["id", "isAccountPrivate", "isSigninAllowed"],
        });
        if (!target || target.isSigninAllowed === false) {
            return { user: null, visibility: "unavailable" };
        }
        const isSelf = Boolean(viewerId) && viewerId === target.id;
        if (!isSelf && viewerId && (await this.isBlockedEitherWay(viewerId, target.id))) {
            return { user: null, visibility: "unavailable" };
        }
        const isPrivate = target.isAccountPrivate === true || target.isAccountPrivate === 1;
        let approvedFollower = false;
        if (viewerId && !isSelf && isPrivate) {
            approvedFollower = Boolean(
                await this.followModel.findOne({ where: { from: viewerId, to: target.id, approved: true } })
            );
        }
        const authorized = isSelf || !isPrivate || approvedFollower;
        if (!authorized) {
            const basic = await this.userModel.findOne({
         where: { id: target.id },
         attributes: ["id", "username", "firstName", "lastName", "isAccountPrivate", "avatar", "bio", "theme"],
            });
            return { user: basic, visibility: "restricted" };
        }
        const full = await this.findUser({ id: target.id });
        return { user: full, visibility: "full" };
    }

    async findUser(params) {
        // Soft-deleted users must not be resolvable through profile/account
        // lookups (identity contract §3: deactivated accounts are not visible).
        return await this.userModel.findOne({
            where: params,
            attributes: this.SAFE_USER,
            include: [
                {
                    model: this.followModel,
                    as: "followings",
                    where: { approved: true },
                    required: false,
                    include: [
                        {
                            model: this.userModel,
                            as: "receiver",
                            attributes: this.SAFE_USER,
                        },
                    ],
                },
                {
                    model: this.followModel,
                    as: "followers",
                    where: { approved: true },
                    required: false,
                    include: [
                        {
                            model: this.userModel,
                            as: "sender",
                            attributes: this.SAFE_USER,
                        },
                    ],
                },
                {
                    model: this.postModel,
                    as: "posts",
                    include: [
                        {
                            model: this.commentModel,
                            as: "postComments",
                            attributes: ["id"],
                        },
                                {
                                    model: this.postReactionModel,
                                    as: "postReactions",
                                    attributes: ["id", "userId"],
                                },
                    ],
                },
            ],
        });
    }

    async findUserWithPassword(params) {
        return await this.userModel.findOne({
            where: params,
            attributes: [...this.SAFE_USER, "password"],
            paranoid: false,
        });
    }

    /** True if either user has blocked the other. */
    async isBlockedEitherWay(a, b) {
        if (!this.blockModel || !a || !b) return false;
        const found = await this.blockModel.findOne({
            where: { [this.Op.or]: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] },
        });
        return Boolean(found);
    }

    /**
     * Approved follower/following counts for a profile. Counts are public
     * metadata and are returned even when the profile's lists are redacted.
     */
    async getProfileCounts(userId) {
        const [followers, following] = await Promise.all([
            this.followModel.count({ where: { to: userId, approved: true } }),
            this.followModel.count({ where: { from: userId, approved: true } }),
        ]);
        return { followers, following };
    }

    async getRelationshipStatus(currentUserId, targetUserId) {
        if (!currentUserId) {
            return {
                requestSent: false,
                followStatus: false,
                followsMe: false
            };
        }

        // Check if current user sent a pending request to target user
        const sentRequest = await this.followModel.findOne({
            where: {
                from: currentUserId,
                to: targetUserId,
                approved: false
            }
        });

        // Check if current user follows target user
        const followStatus = await this.followModel.findOne({
            where: {
                from: currentUserId,
                to: targetUserId,
                approved: true
            }
        });

        // Check if target user follows current user
        const followsMe = await this.followModel.findOne({
            where: {
                from: targetUserId,
                to: currentUserId,
                approved: true
            }
        });

        return {
            requestSent: !!sentRequest,
            followStatus: !!followStatus,
            followsMe: !!followsMe
        };
    }

    /**
     * Search users by username, first name or last name.
     *
     * Privacy-aware: the viewer's own account and any account blocked in either
     * direction are excluded. Results are paginated and ordered by username so
     * the page slice and total stay exact.
     */
    async findAllUsers(text, { viewerId = null, limit = 20, offset = 0 } = {}) {
        const raw = typeof text === "string" ? text.replace(/[%_]/g, "").trim() : "";
        if (!raw) return { rows: [], count: 0 };

        const pattern = `%${raw}%`;
        const where = {
            [this.Op.or]: [
                { username: { [this.Op.like]: pattern } },
                { firstName: { [this.Op.like]: pattern } },
                { lastName: { [this.Op.like]: pattern } },
            ],
        };

        const excluded = new Set();
        if (viewerId) {
            excluded.add(viewerId);
            if (this.blockModel) {
                const blocks = await this.blockModel.findAll({
                    where: {
                        [this.Op.or]: [{ blockerId: viewerId }, { blockedId: viewerId }],
                    },
                    attributes: ["blockerId", "blockedId"],
                });
                for (const row of blocks) {
                    excluded.add(row.blockerId === viewerId ? row.blockedId : row.blockerId);
                }
            }
        }
        if (excluded.size > 0) {
            where.id = { [this.Op.notIn]: [...excluded] };
        }

        const [rows, count] = await Promise.all([
            this.userModel.findAll({
                where,
                attributes: this.SAFE_USER,
                order: [["username", "ASC"]],
                limit,
                offset,
            }),
            this.userModel.count({ where }),
        ]);
        return { rows, count };
    }

    async changePrivacy(id) {
        const user = await this.findUser({ id });
        user.isAccountPrivate = 1 - user.isAccountPrivate;
        return await user.save();
    }

    async checkPassword(currentPass, pass) {
        return await this.bcryptService.compare(currentPass, pass);
    }

    async hashPassword(password) {
        return await this.bcryptService.hash(password);
    }

    async setBio(id, bio) {
        return await this.userModel.update({ bio }, { where: { id } });
    }

    async setTheme(id, theme) {
        return await this.userModel.update({ theme }, { where: { id } });
    }

    async getPreferences(id) {
        const user = await this.userModel.findOne({
            where: { id },
            attributes: ["preferences"],
        });
        if (!user || !user.preferences) return {};
        try {
            return JSON.parse(user.preferences);
        } catch {
            return {};
        }
    }

    async setPreferences(id, preferences) {
        const user = await this.findUser({ id });
        user.preferences = JSON.stringify(preferences);
        return await user.save();
    }

    async deleteUserAccount(userId) {
        return await this.sequelize.transaction(async (t) => {
            const user = await this.userModel.findOne({
                where: { id: userId },
                attributes: ["username", "firstName", "lastName"],
                transaction: t,
                paranoid: false,
            });

            if (!user) return null;

            const { username, firstName, lastName } = user;

            await this.followModel.destroy({
                where: {
                    [this.Op.or]: [{ from: userId }, { to: userId }],
                },
                transaction: t,
            });

            await this.userModel.destroy({
                where: { id: userId },
                transaction: t,
            });

            // Clean up chats only after the user is soft-deleted so that a
            // 1:1 chat is removed when both members are deleted (order matters:
            // cleanup must see this user's deletedAt).
            await this.chatService.cleanupChatsForDeletedUser(userId, t);

            return { username, firstName, lastName };
        });
    }
}
