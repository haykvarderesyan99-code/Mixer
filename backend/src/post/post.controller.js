export class PostController {
    constructor(service, notificationService = null) {
        this.notificationService = notificationService;
        this.service = service;

        this.createNewPost = this.createNewPost.bind(this);
        this.getPostInfo = this.getPostInfo.bind(this);
        this.like = this.like.bind(this);
        this.getAllLikes = this.getAllLikes.bind(this);
        this.deletePost = this.deletePost.bind(this);
        this.updatePost = this.updatePost.bind(this);
        this.getFeed = this.getFeed.bind(this);
        this.savePost = this.savePost.bind(this);
        this.unsavePost = this.unsavePost.bind(this);
        this.getSavedPosts = this.getSavedPosts.bind(this);
    }

    async getFeed(req, res) {
        const rawLimit = Number.parseInt(req.query.limit, 10);
        const rawOffset = Number.parseInt(req.query.offset, 10);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 20;
        const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

        // `?scope=following` returns the authenticated user's personalized feed:
        // their own posts + posts from users they follow. Default preserves the
        // existing all-public-posts contract for backward compatibility.
        if (req.query.scope === "following" && typeof this.service.findFollowingAuthorIds === "function") {
            let authorIds;
            try {
                authorIds = await this.service.findFollowingAuthorIds(req.user.id);
            } catch {
                return res.status(503).send({ message: "Feed privacy could not be verified." });
            }
            const { rows, count } = await this.service.findPostsByAuthors({ authorIds, limit, offset });
            return res.status(200).send({ posts: rows, limit, offset, total: count });
        }

        const excludeAuthorIds = await this.service.getBlockedUserIds(req.user.id);
        const posts = await this.service.findPosts({ limit, offset, excludeAuthorIds });
        const total = await this.service.countPosts({ excludeAuthorIds });
        return res.status(200).send({ posts, limit, offset, total });
    }

    async createNewPost(req, res) {
        const { title, description, location, tags } = req.body;
        if (typeof title !== 'string' || !title.trim() || title.length > 255) {
            return res.status(400).send({ message: 'A post title (max 255 chars) is required.' });
        }
        const { id } = req.user;
        const postImage = req.file ? req.file.filename : null;

        // Parse tags if it's a JSON string; reject malformed input instead of
        // letting JSON.parse throw an unhandled 500.
        let parsedTags = tags;
        if (tags !== undefined && tags !== null) {
            if (typeof tags === 'string') {
                if (tags.length > 8192) {
                    return res.status(400).send({ message: 'Tags are too large.' });
                }
                try {
                    parsedTags = JSON.parse(tags);
                } catch {
                    return res.status(400).send({ message: 'Tags must be a valid JSON array.' });
                }
            }
            if (!Array.isArray(parsedTags) || parsedTags.length > 50) {
                return res.status(400).send({ message: 'Tags must be an array with at most 50 entries.' });
            }
            if (parsedTags.some((tag) => typeof tag !== 'string' || tag.length > 64)) {
                return res.status(400).send({ message: 'Each tag must be text no longer than 64 characters.' });
            }
        } else {
            parsedTags = [];
        }

        const newPost = await this.service.createPost(
            title,
            description,
            id,
            postImage,
            parsedTags,
            location
        );
        const postInfo = await this.service.findPost(newPost.id);

        return res.status(201).send({ postInfo });
    }

    async getPostInfo(req, res) {
        const { postId } = req.params;
        const postInfo = await this.service.getPostInformation(postId);
        if (!postInfo) {
            return res.status(404).send({ message: 'Post not found.' });
        }
        return res.status(200).send({ postInfo });
    }

    async updatePost(req, res) {
        const { title, description, location, tags } = req.body;
        if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 255)) {
            return res.status(400).send({ message: 'A post title (max 255 chars) is required.' });
        }
        let parsedTags;
        if (tags !== undefined) {
            let candidate = tags;
            if (typeof tags === 'string') {
                if (tags.length > 8192) return res.status(400).send({ message: 'Tags are too large.' });
                try { candidate = JSON.parse(tags); } catch {
                    return res.status(400).send({ message: 'Tags must be a valid JSON array.' });
                }
            }
            if (!Array.isArray(candidate) || candidate.length > 50) {
                return res.status(400).send({ message: 'Tags must be an array with at most 50 entries.' });
            }
            if (candidate.some((tag) => typeof tag !== 'string' || tag.length > 64)) {
                return res.status(400).send({ message: 'Each tag must be text no longer than 64 characters.' });
            }
            parsedTags = candidate;
        }
        const updates = {};
        if (title !== undefined) updates.title = title;
        if (description !== undefined) updates.description = String(description).slice(0, 4096);
        if (location !== undefined) updates.location = String(location).slice(0, 255);
        if (parsedTags !== undefined) updates.tags = parsedTags;
        if (Object.keys(updates).length === 0) {
            return res.status(400).send({ message: 'No updatable fields supplied.' });
        }
        await this.service.updatePost(req.post, updates);
        const postInfo = await this.service.getPostInformation(req.post.id);
        return res.status(200).send({ postInfo });
    }

    async deletePost(req, res) {
        await this.service.deletePost(req.post);
        return res.status(200).send({ message: "Post deleted successfully" });
    }

    async like(req, res) {
        const { id } = req.user;
        const { postId } = req.params;
        const reaction = await this.service.createReaction(id, postId);
        // Notify the post author (not self) — best effort, never blocks the like.
        try {
            if (this.notificationService) {
                const post = await this.service.findPost(postId);
                if (post && post.authorId !== id) {
                    await this.notificationService.create({
                        userId: post.authorId, actorId: id, type: "like", entityType: "post", entityId: String(postId),
                    });
                }
            }
        } catch { /* notification failures must not break the primary action */ }
        return res.status(200).send({ reactionStatus: true, reaction });
    }

    async getAllLikes(req, res) {
        const { postId } = req.params;
        const reactions = await this.service.findAllReactions(postId);
        return res.status(200).send({ reactions });
    }

    // POST /posts/:postId/save — idempotent save; enforces post existence and
    // viewer visibility (own/public/approved-follower of private author).
    async savePost(req, res) {
        const userId = req.user.id;
        const postId = Number(req.params.postId);
        if (!Number.isInteger(postId) || postId <= 0) {
            return res.status(400).send({ message: "Invalid postId." });
        }
        const post = await this.service.findPost(postId);
        if (!post) return res.status(404).send({ message: "Post not found." });
        const allowed = await this.service.canViewerAccessPost(userId, post);
        if (!allowed) return res.status(403).send({ message: "Forbidden." });
        await this.service.savePost(userId, postId);
        return res.status(200).send({ saved: true });
    }

    async unsavePost(req, res) {
        const userId = req.user.id;
        const postId = Number(req.params.postId);
        if (!Number.isInteger(postId) || postId <= 0) {
            return res.status(400).send({ message: "Invalid postId." });
        }
        await this.service.unsavePost(userId, postId);
        return res.status(200).send({ saved: false });
    }

    async getSavedPosts(req, res) {
        const rawLimit = Number.parseInt(req.query.limit, 10);
        const rawOffset = Number.parseInt(req.query.offset, 10);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 20;
        const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
        const { rows, count } = await this.service.findSavedPosts(req.user.id, { limit, offset });
        const posts = rows.map((row) => ({ ...row.post.toJSON(), savedAt: row.createdAt }));
        return res.status(200).send({ posts, limit, offset, total: count });
    }
}
