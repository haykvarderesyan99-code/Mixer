export class PostController {
    constructor(service, mediaService, notificationService = null) {
        this.notificationService = notificationService;
        this.service = service;
        this.mediaService = mediaService;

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

    async getPostInfo(req, res) {
        const { postId } = req.params;
        const postInfo = await this.service.getPostInformation(postId);
        if (!postInfo) {
            return res.status(404).send({ message: 'Post not found.' });
        }
        return res.status(200).send({ postInfo });
    }

    async createNewPost(req, res) {
        const { title, description, location, tags } = req.body;
        if (typeof title !== 'string' || !title.trim() || title.length > 255) {
            return res.status(400).send({ message: 'A post title (max 255 chars) is required.' });
        }
        const { id } = req.user;
        const userToken = req.headers.authorization?.replace(/^Bearer\s+/i, "");

        let postImage = null;
        let postImageUrl = null;
        if (req.file && this.mediaService) {
            try {
                const uploadResult = await this.mediaService.upload({
                    filePath: req.file.path,
                    mimetype: req.file.mimetype,
                    size: req.file.size,
                    originalName: req.file.originalname,
                    userId: req.supabaseUserId || req.user?.id,
                    userToken,
                });
                // Store the permanent storage path as the canonical media
                // reference (not an expiring signed URL). Return a short-lived
                // signed URL alongside so the creator can display it immediately.
                postImage = uploadResult.filename;
                postImageUrl = uploadResult.url;
            } catch (uploadError) {
                return res.status(uploadError?.status ?? 502).send({
                    message: uploadError?.message ?? 'Media upload failed.',
                });
            }
        }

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
        // Return the cached signed URL (7-day expiry) for immediate display.
        // Viewers can refresh via GET /posts/:postId/media/sign if expired.
        if (postInfo && postImageUrl) {
            postInfo = { ...postInfo, postImageUrl };
        }
        return res.status(201).send({ postInfo });
    }

    async updatePost(req, res) {
        const { title, description, location, tags } = req.body;
        if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 255)) {
            return res.status(400).send({ message: 'A post title (max 255 chars) is required.' });
        }
        const post = req.post ?? await this.service.findPost(req.params.postId);
        if (!post) return res.status(404).send({ message: 'Post not found.' });
        if (Number(post.authorId) !== Number(req.user.id)) {
            return res.status(403).send({ message: 'You can only edit your own posts.' });
        }
        const updates = {};
        if (title !== undefined) updates.title = title.trim();
        if (description !== undefined) updates.description = description;
        if (location !== undefined) updates.location = location;
        if (tags !== undefined) {
            if (typeof tags === 'string') {
                try { updates.tags = JSON.parse(tags); } catch { return res.status(400).send({ message: 'Tags must be a valid JSON array.' }); }
            } else { updates.tags = tags; }
        }
        const updated = await this.service.updatePost(post, updates);
        return res.status(200).send({ postInfo: updated });
    }

    async deletePost(req, res) {
        const post = req.post ?? await this.service.findPost(req.params.postId);
        if (!post) return res.status(404).send({ message: 'Post not found.' });
        if (Number(post.authorId) !== Number(req.user.id)) {
            return res.status(403).send({ message: 'You can only delete your own posts.' });
        }
        await this.service.deletePost(post);
        return res.status(200).send({ message: 'Post deleted.' });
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

    /**
     * Re-sign media for a post so the owner can refresh an expired signed URL.
     * Only the post author may re-sign; extracts the storage path from the
     * stored signed URL (or uses it directly if it is already a raw path).
     */
    async reSignPostMedia(req, res) {
        const { postId } = req.params;
        const post = await this.service.getPostInformation(postId);
        if (!post) return res.status(404).send({ message: "Post not found." });
        if (Number(post.authorId) !== Number(req.user.id)) {
            return res.status(403).send({ message: "You can only re-sign your own media." });
        }
        if (!post.postImage) {
            return res.status(400).send({ message: "This post has no media." });
        }
        const userToken = req.headers.authorization?.replace(/^Bearer\s+/i, "");
        // Extract the storage path from a Supabase signed URL, or use the value
        // directly if it is already a raw storage path.
        let path = post.postImage;
        const signMatch = path.match(/\/object\/sign\/media\/(.+?)\?/);
        if (signMatch) {
            path = decodeURIComponent(signMatch[1]);
        }
        const expiresIn = Number.parseInt(req.query.expiresIn, 10) || 7 * 24 * 60 * 60;
        try {
            const signedUrl = await this.mediaService.signUrl({ path, expiresIn, userToken });
            return res.status(200).send({ url: signedUrl, path });
        } catch (signError) {
            return res.status(signError?.status ?? 502).send({
                message: signError?.message ?? "Failed to re-sign media URL.",
            });
        }
    }
}
