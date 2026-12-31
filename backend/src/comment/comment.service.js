import { Op } from "sequelize";

export class CommentService {
    constructor(userModel, commentModel, commentReactionModel, SAFE_USER, postModel, followModel = null, blockModel = null) {
        this.userModel = userModel;
        this.commentModel = commentModel;
        this.commentReactionModel = commentReactionModel;
        this.SAFE_USER = SAFE_USER;
        this.postModel = postModel ?? null;
        this.followModel = followModel;
        this.blockModel = blockModel;

        this.getBlockedUserIds = this.getBlockedUserIds.bind(this);
        this.canViewerAccessPost = this.canViewerAccessPost.bind(this);
        this.getPostForViewer = this.getPostForViewer.bind(this);
    }

    async getBlockedUserIds(userId) {
        if (!this.blockModel) return [];
        const viewerId = Number(userId);
        if (!Number.isFinite(viewerId)) return [];
        // Block rows store blockerId (who initiated the block) and blockedId
        // (who was blocked). Either direction restricts visibility, so query
        // both columns and map each row to the *other* party.
        const rows = await this.blockModel.findAll({
            where: { [Op.or]: [{ blockerId: viewerId }, { blockedId: viewerId }] },
            attributes: ["blockerId", "blockedId"],
        });
        return rows.map((row) =>
            Number(row.blockerId) === viewerId ? Number(row.blockedId) : Number(row.blockerId),
        );
    }

    async canViewerAccessPost(userId, post) {
        if (!post) return false;
        if (Number(post.authorId) === Number(userId)) return true;
        if (this.blockModel) {
            if ((await this.getBlockedUserIds(userId)).includes(Number(post.authorId))) return false;
        }
        const author = await this.userModel.findByPk(post.authorId, { attributes: ["id", "isAccountPrivate"] });
        if (!author) return false;
        if (!author.isAccountPrivate) return true;
        if (!this.followModel) return false;
        const follow = await this.followModel.findOne({
            where: { from: userId, to: post.authorId, approved: true },
        });
        return Boolean(follow);
    }

    async getPostForViewer(userId, postId) {
        const post = await this.postModel?.findByPk(postId);
        if (!post) return null;
        if (!(await this.canViewerAccessPost(userId, post))) return null;
        return post;
    }

    async findPostComments(postId, { includeReplies = false } = {}) {
        const where = { postId };
        if (includeReplies) {
            where.parentCommentId = null;
        }
        return await this.commentModel.findAll({
            where,
            include: [
                {
                    model: this.userModel,
                    as: "user",
                    attributes: this.SAFE_USER,
                },
                {
                    model: this.commentReactionModel,
                    as: "reactions",
                },
            ],
        });
    }

    async findCommentThread(postId, commentId) {
        const comment = await this.commentModel.findByPk(commentId, {
            include: [
                {
                    model: this.commentModel,
                    as: "parent",
                    attributes: this.SAFE_USER,
                },
                {
                    model: this.commentModel,
                    as: "replies",
                    include: [
                        {
                            model: this.userModel,
                            as: "user",
                            attributes: this.SAFE_USER,
                        },
                    ],
                },
            ],
        });
        return comment;
    }

    async createComment(postId, userId, text, parentCommentId) {
        // Existence check first: an unknown postId previously surfaced as an
        // unhandled FK violation (500). Fail closed with 404 instead.
        const post = await this.postModel.findByPk(postId);
        if (!post) {
            const notFound = new Error("Post not found.");
            notFound.status = 404;
            throw notFound;
        }

        // Validate parent comment belongs to this post if provided
        if (parentCommentId) {
            const parentComment = await this.commentModel.findByPk(parentCommentId);
            if (!parentComment || parentComment.postId !== postId) {
                const notFound = new Error("Parent comment not found or does not belong to this post.");
                notFound.status = 404;
                throw notFound;
            }
        }

        const comment = await this.commentModel.create({
            postId,
            userId,
            text,
            parentCommentId,
        });

        await comment.reload({
            include: [
                {
                    model: this.userModel,
                    as: "user",
                    attributes: this.SAFE_USER,
                },
                {
                    model: this.commentModel,
                    as: "parent",
                },
            ],
        });

        return comment;
    }

    async getComment(id) {
        return await this.commentModel.findByPk(id);
    }

    async findCommentReactions(commentId) {
        return await this.commentReactionModel.findAll({
            where: { commentId },
            include: [
                {
                    model: this.userModel,
                    as: "user",
                    attributes: this.SAFE_USER,
                },
            ],
        });
    }
    async getCommentReaction(commentId, userId) {
        return await this.commentReactionModel.findOne({
            where: {
                commentId,
                userId,
            },
        });
    }

    async createCommentReaction(commentId, userId) {
        return await this.commentReactionModel.create({ commentId, userId });
    }

    async deleteUserComment(comment) {
        return await comment.destroy();
    }
}
