import { Op } from "sequelize";

export class PostService {
    constructor(
        userModel,
        postModel,
        commentModel,
        postReactionModel,
        commentReactionModel,
        SAFE_USER,
        followModel = null,
        savedPostModel = null,
        blockModel = null
    ) {
        this.userModel = userModel;
        this.postModel = postModel;
        this.commentModel = commentModel;
        this.postReactionModel = postReactionModel;
        this.commentReactionModel = commentReactionModel;
        this.followModel = followModel;
        this.savedPostModel = savedPostModel;
        this.blockModel = blockModel;

        this.SAFE_USER = SAFE_USER;
    }

    async createPost(title, description, authorId, postImage, tags, location, postImageUrl = null) {
        return await this.postModel.create({
            title,
            description,
            authorId,
            postImage,
            postImageUrl,
            tags,
            location,
        });
    }

    async findPost(id) {
        return await this.postModel.findOne({ where: { id } });
    }

    async getPostInformation(id) {
        return await this.postModel.findByPk(id, {
            include: [
                {
                    model: this.userModel,
                    as: "author",
                    attributes: this.SAFE_USER,
                },
                {
                    model: this.commentModel,
                    as: "postComments",
                    include: [
                        {
                            model: this.userModel,
                            as: "user",
                            attributes: this.SAFE_USER,
                        },
                        {
                            model: this.commentReactionModel,
                            as: "reactions",
                            include: {
                                model: this.userModel,
                                as: "user",
                                attributes: this.SAFE_USER,
                            },
                        },
                    ],
                },
                {
                    model: this.postReactionModel,
                    as: "postReactions",
                    include: {
                        model: this.userModel,
                        as: "reactedBy",
                        attributes: this.SAFE_USER,
                    },
                },
            ],
        });
    }

    async findReaction(userId, postId) {
        return await this.postReactionModel.findOne({
            where: { userId, postId },
        });
    }

    async createReaction(userId, postId) {
        const reaction = await this.postReactionModel.create({
            postId,
            userId,
        });

        return await reaction.reload({
            include: {
                model: this.userModel,
                as: "reactedBy",
                attributes: this.SAFE_USER,
            },
        });
    }

    async findAllReactions(postId) {
        return await this.postReactionModel.findAll({
            where: {
                postId,
            },
        });
    }

    async findPosts({ limit = 20, offset = 0, excludeAuthorIds = [] } = {}) {
        const where = excludeAuthorIds.length > 0 ? { authorId: { [Op.notIn]: excludeAuthorIds } } : {};
        return await this.postModel.findAll({
            where,
            limit,
            offset,
            order: [["createdAt", "DESC"]],
            include: [
                {
                    model: this.userModel,
                    as: "author",
                    attributes: this.SAFE_USER,
                },
                {
                    model: this.commentModel,
                    as: "postComments",
                    required: false,
                    include: [
                        {
                            model: this.userModel,
                            as: "user",
                            attributes: this.SAFE_USER,
                        },
                        {
                            model: this.commentReactionModel,
                            as: "reactions",
                            required: false,
                            include: [
                                {
                                    model: this.userModel,
                                    as: "user",
                                    attributes: this.SAFE_USER,
                                },
                            ],
                        },
                    ],
                },
            ],
        });
    }

    async countPosts({ excludeAuthorIds = [] } = {}) {
        const where = excludeAuthorIds.length > 0 ? { authorId: { [Op.notIn]: excludeAuthorIds } } : {};
        return await this.postModel.count({ where });
    }

    async findPostsByAuthors({ authorIds, limit = 20, offset = 0 }) {
        const where = Array.isArray(authorIds) && authorIds.length > 0
            ? { authorId: { [Op.in]: authorIds } }
            : {};
        const [rows, count] = await Promise.all([
            this.postModel.findAll({
                where,
                limit,
                offset,
                order: [["createdAt", "DESC"]],
                include: [
                    { model: this.userModel, as: "author", attributes: this.SAFE_USER },
                ],
            }),
            this.postModel.count({ where }),
        ]);
        return { rows, count };
    }

    // ---- Saved posts (Phase 3B) ----
    // Visibility: a post is visible to `userId` iff it exists and either it is
    // their own, the author is public, or the author is private and the viewer
    // is an approved follower. Anything unresolved fails closed.
    async canViewerAccessPost(userId, post) {
        if (!post) return false;
        if (post.authorId === userId) return true;
        if (this.blockModel) {
            const blocked = await this.getBlockedUserIds(userId);
            if (blocked.includes(post.authorId)) return false;
        }
        const author = await this.userModel.findByPk(post.authorId, {
            attributes: ["id", "isAccountPrivate"],
        });
        if (!author) return false;
        if (!author.isAccountPrivate) return true;
        if (!this.followModel) return false;
        const follow = await this.followModel.findOne({
            where: { from: userId, to: post.authorId, approved: true },
        });
        return Boolean(follow);
    }

    async findSavedPost(userId, postId) {
        return await this.savedPostModel.findOne({ where: { userId, postId } });
    }

    async savePost(userId, postId) {
        // Idempotent: return existing row if already saved (no duplicates).
        const existing = await this.findSavedPost(userId, postId);
        if (existing) return existing;
        try {
            return await this.savedPostModel.create({ userId, postId });
        } catch (error) {
            // Unique-constraint race -> treat as already saved.
            if (error?.name === "SequelizeUniqueConstraintError") {
                return await this.findSavedPost(userId, postId);
            }
            throw error;
        }
    }

    async unsavePost(userId, postId) {
        const existing = await this.findSavedPost(userId, postId);
        if (!existing) return false;
        await existing.destroy();
        return true;
    }

    async findSavedPosts(userId, { limit = 20, offset = 0 } = {}) {
        const rows = await this.savedPostModel.findAll({
            where: { userId },
            order: [["createdAt", "DESC"]],
            include: [
                {
                    model: this.postModel,
                    as: "post",
                    required: true,
                    include: [
                        { model: this.userModel, as: "author", attributes: this.SAFE_USER },
                        { model: this.commentModel, as: "postComments", required: false },
                    ],
                },
            ],
        });
        // Visibility filter: drop posts authored by private accounts the viewer
        // cannot access; deleted posts are already excluded by required:true.
        const visible = [];
        for (const row of rows) {
            if (!row.post) continue;
            // Saved posts are the viewer's own; they may view their own posts
            // and any public post. Private-author posts require approval.
            // eslint-disable-next-line no-await-in-loop
            if (await this.canViewerAccessPost(userId, row.post)) visible.push(row);
        }
        const total = visible.length;
        return { rows: visible.slice(offset, offset + limit), count: total };
    }


    /**
 * Feed scoped to a viewer with full visibility enforcement.
 * Default scope returns the viewer's own posts plus posts from approved
 * followers of the viewer; `following` scope returns posts from accounts the
 * viewer follows. Private-author posts are included only for the owner or an
 * approved follower; blocked authors are always excluded. All candidates are
 * loaded, filtered, then paginated so the page slice and total stay exact.
 */
    async findFeedPosts(userId, { limit = 20, offset = 0, following = false, excludeAuthorIds = [] } = {}) {
        const authorIds = following ? await this.findFollowingAuthorIds(userId) : null;
        const candidates = authorIds
            ? (await this.findPostsByAuthors({ authorIds, limit: 100000, offset: 0 })).rows
            : await this.findPosts({ limit: 100000, offset: 0, excludeAuthorIds });
        const visible = [];
        for (const post of candidates) {
            if (await this.canViewerAccessPost(userId, post)) visible.push(post);
        }
        return { rows: visible.slice(offset, offset + limit), count: visible.length };
    }

    /** Ids of users blocked in either direction relative to `userId`. */
    async getBlockedUserIds(userId) {
        if (!this.blockModel) return [];
        const rows = await this.blockModel.findAll({
            where: {
                [Op.or]: [{ blockerId: userId }, { blockedId: userId }],
            },
            attributes: ["blockerId", "blockedId"],
        });
        const ids = new Set();
        for (const row of rows) {
            ids.add(row.blockerId === userId ? row.blockedId : row.blockerId);
        }
        return [...ids];
    }

    async findFollowingAuthorIds(userId) {
        if (!this.followModel) return [userId];
        const rows = await this.followModel.findAll({ where: { from: userId, approved: true }, attributes: ["to"] });
        const followingIds = rows.map((r) => r.to);
        if (followingIds.length === 0) return [userId];
        // Exclude posts from private accounts the viewer is not approved to
        // access; privacy cannot be established for a followed user whose
        // record is missing (fail closed).
        const followed = await this.userModel.findAll({
            where: { id: { [Op.in]: followingIds } },
            attributes: ["id", "isAccountPrivate"],
        });
        // The source rows are already filtered to approved=true. Therefore
        // every existing followed user (including private profiles) is visible
        // by this contract; pending requests never enter followingIds. Still
        // filter out missing users so stale relationship rows fail closed.
        const existingIds = new Set(followed.map((u) => u.id));
        const blockedIds = new Set(await this.getBlockedUserIds(userId));
        return [userId, ...followingIds.filter((id) => existingIds.has(id) && !blockedIds.has(id))];
    }

    /**
     * Search posts by title/description/tags, respecting privacy and blocks.
     *
     * Candidates are loaded and privacy-filtered BEFORE pagination so the page
     * slice and total stay exact (a DB-level LIMIT would let inaccessible posts
     * consume the page and hide accessible ones). `searchPattern` may be a raw
     * query or a `%query%` pattern; wildcards are stripped from user input.
     */
    async searchPosts(searchPattern, viewerId, limit = 20, offset = 0) {
        const raw = typeof searchPattern === "string"
            ? searchPattern.replace(/^%+|%+$/g, "").replace(/[%_]/g, "").trim()
            : "";
        if (!raw) return { rows: [], count: 0 };

        const pattern = `%${raw}%`;
        const tagQuery = raw.replace(/^#/, "").trim();
        const orClauses = [
            { title: { [Op.like]: pattern } },
            { description: { [Op.like]: pattern } },
        ];
        if (tagQuery) {
            const sequelize = this.postModel.sequelize;
            orClauses.push(
                sequelize.where(
                    sequelize.cast(sequelize.col("Post.tags"), "TEXT"),
                    { [Op.like]: `%${tagQuery}%` }
                )
            );
        }

        const candidates = await this.postModel.findAll({
            where: { [Op.or]: orClauses },
            order: [["createdAt", "DESC"]],
            include: [
                {
                    model: this.userModel,
                    as: "author",
                    attributes: this.SAFE_USER,
                },
            ],
        });

        // Privacy filter: fail closed. A post is visible iff the viewer can access it.
        const visible = [];
        for (const post of candidates) {
            if (await this.canViewerAccessPost(viewerId, post)) {
                visible.push(post);
            }
        }

        return { rows: visible.slice(offset, offset + limit), count: visible.length };
    }

    async updatePost(post, updates) {
        return await post.update(updates);
    }

    async deletePost(post) {
        return await post.destroy();
    }
}
