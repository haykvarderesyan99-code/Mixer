/**
 * Resolve a post the viewer is allowed to see, sending the response on failure.
 * Missing and forbidden posts return the same 404 to avoid existence disclosure;
 * privacy/block lookup failures fail closed with 503.
 */
async function loadViewablePost(service, userId, postId, res) {
    let post;
    try {
        post = await service.getPostForViewer(userId, postId);
    } catch (error) {
        console.error("Comment privacy check failed.", {
            name: error instanceof Error ? error.name : "UnknownError",
        });
        res.status(503).send({ message: "Post privacy could not be verified." });
        return null;
    }
    if (!post) {
        res.status(404).send({ message: "Post not found." });
        return null;
    }
    return post;
}

export class CommentController {
    constructor(service, userModel, SAFE_USER, notificationService = null) {
        this.notificationService = notificationService;
        this.service = service;
        this.userModel = userModel;
        this.SAFE_USER = SAFE_USER;

        this.getAllComments = this.getAllComments.bind(this);
        this.addComment = this.addComment.bind(this);
        this.react = this.react.bind(this);
        this.deleteComment = this.deleteComment.bind(this);
    }

    async getAllComments(req, res) {
        const { postId } = req.params;
        if (!/^[1-9]\d*$/.test(String(postId))) {
            return res.status(400).send({ message: 'A valid postId is required.' });
        }
        const post = await loadViewablePost(this.service, req.user.id, postId, res);
        if (!post) return;
        const comments = await this.service.findPostComments(postId);
        return res.status(200).send({ comments });
    }

    async addComment(req, res) {
        const { postId } = req.params;
        const { text } = req.body;
        const { id } = req.user;
        if (!/^[1-9]\d*$/.test(String(postId))) {
            return res.status(400).send({ message: 'A valid postId is required.' });
        }
        if (typeof text !== 'string' || !text.trim() || text.length > 4096) {
            return res.status(400).send({ message: 'A comment (max 4096 chars) is required.' });
        }
        const post = await loadViewablePost(this.service, id, postId, res);
        if (!post) return;
        try {
            const comment = await this.service.createComment(postId, id, text);
            try {
                if (this.notificationService && this.service.postModel) {
                    const post = await this.service.postModel.findByPk(postId);
                    if (post && post.authorId !== id) {
                        await this.notificationService.create({
                            userId: post.authorId, actorId: id, type: "comment", entityType: "post", entityId: String(postId), text: text.slice(0, 120),
                        });
                    }
                }
            } catch { /* best effort */ }
            return res.status(201).send({ comment });
        } catch (error) {
            if (error?.status === 404) return res.status(404).send({ message: "Post not found." });
            throw error;
        }
    }

    async deleteComment(req, res) {
        await this.service.deleteUserComment(req.comment);
        return res
            .status(200)
            .send({ message: "Comment deleted successfully!" });
    }

    async react(req, res) {
        const { commentId } = req.params;
        const { id } = req.user;
        const comment = await this.service.getComment(commentId);
        if (!comment) return res.status(404).send({ message: "Comment not found." });
        const post = await loadViewablePost(this.service, id, comment.postId, res);
        if (!post) return;

        const commentReaction = await this.service.createCommentReaction(
            commentId,
            id
        );

        await commentReaction.reload({
            include: {
                model: this.userModel,
                as: "user",
                attributes: this.SAFE_USER,
            },
        });

        return res
            .status(201)
            .send({ commentReactionStatus: true, commentReaction });
    }

    async getAllReactions(req, res) {
        const { commentId } = req.params;
        if (!/^[1-9]\d*$/.test(String(commentId))) {
            return res.status(400).send({ message: "A valid commentId is required." });
        }
        const comment = await this.service.getComment(commentId);
        if (!comment) return res.status(404).send({ message: "Comment not found." });
        const post = await loadViewablePost(this.service, req.user.id, comment.postId, res);
        if (!post) return;
        const reactions = await this.service.findCommentReactions(commentId);
        return res.status(200).send({ reactions });
    }
}
