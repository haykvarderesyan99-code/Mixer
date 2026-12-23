export class CommentService {
    constructor(userModel, commentModel, commentReactionModel, SAFE_USER, postModel) {
        this.userModel = userModel;
        this.commentModel = commentModel;
        this.commentReactionModel = commentReactionModel;
        this.SAFE_USER = SAFE_USER;
        this.postModel = postModel ?? null;

        this.findPostComments = this.findPostComments.bind(this);
        this.createComment = this.createComment.bind(this);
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
