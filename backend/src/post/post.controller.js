import { clampSignedUrlExpiresIn } from "../../lib/supabaseStorage.js";

/**
 * Resolve whether `userId` may view `post`. Returns true/false, or null when
 * the privacy/block lookup failed (a fail-closed 503 has already been sent).
 */
async function canViewPost(service, userId, post, res) {
    try {
        return await service.canViewerAccessPost(userId, post);
    } catch (error) {
        console.error("Post privacy check failed.", {
            name: error instanceof Error ? error.name : "UnknownError",
        });
        res.status(503).send({ message: "Post privacy could not be verified." });
        return null;
    }
}

/** Convert a Sequelize instance (or plain object) into a response object. */
function toPlainPost(post) {
    if (post && typeof post.toJSON === "function") return post.toJSON();
    return post ?? null;
}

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
        this.searchPosts = this.searchPosts.bind(this);
        this.savePost = this.savePost.bind(this);
        this.unsavePost = this.unsavePost.bind(this);
        this.getSavedPosts = this.getSavedPosts.bind(this);
        this.signPostMedia = this.signPostMedia.bind(this);
    }

    async getFeed(req, res) {
        const rawLimit = Number.parseInt(req.query.limit, 10);
        const rawOffset = Number.parseInt(req.query.offset, 10);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 20;
        const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

        // `?scope=following` returns the authenticated user's personalized feed:
        // their own posts + posts from users they follow. `?scope=mine` returns
        // only the user's own posts (used for the profile post count). Default
        // preserves the existing all-public-posts contract for backward compatibility.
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

        if (req.query.scope === "mine") {
            const { rows, count } = await this.service.findPostsByAuthors({ authorIds: [req.user.id], limit, offset });
            return res.status(200).send({ posts: rows, limit, offset, total: count });
        }

        let posts;
        try {
            const excludeAuthorIds = await this.service.getBlockedUserIds(req.user.id);
            posts = await this.service.findFeedPosts(req.user.id, {
                limit,
                offset,
                following: false,
                excludeAuthorIds,
            });
        } catch (error) {
            console.error("Feed privacy check failed.", {
                name: error instanceof Error ? error.name : "UnknownError",
            });
            return res.status(503).send({ message: "Feed privacy could not be verified." });
        }
        return res.status(200).send({ posts: posts.rows, limit, offset, total: posts.count });
    }

    async searchPosts(req, res) {
        const { query } = req.params;
        const rawLimit = Number.parseInt(req.query.limit, 10);
        const rawOffset = Number.parseInt(req.query.offset, 10);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 20;
        const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

        if (!query || query.trim().length === 0) {
            return res.status(400).send({ message: "Search query is required." });
        }

        const searchPattern = `%${query.trim()}%`;
        let posts;
        try {
            posts = await this.service.searchPosts(searchPattern, req.user.id, limit, offset);
        } catch (error) {
            console.error("Post search failed.", { name: error instanceof Error ? error.name : "UnknownError" });
            return res.status(503).send({ message: "Post search could not be completed." });
        }
        return res.status(200).send({ posts: posts.rows, limit, offset, total: posts.count });
    }

    async getPostInfo(req, res) {
        const { postId } = req.params;
        const post = await this.service.findPost(postId);
        if (!post) {
            return res.status(404).send({ message: 'Post not found.' });
        }
        const allowed = await canViewPost(this.service, req.user.id, post, res);
        if (allowed === null) return;
        if (!allowed) {
            // Same response as a missing post: do not disclose that a private
            // post exists to a viewer who is not allowed to read it.
            return res.status(404).send({ message: 'Post not found.' });
        }
        const postInfo = await this.service.getPostInformation(postId);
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

        // Store only the durable object path; never persist a signed bearer URL.
        let newPost;
        try {
            newPost = await this.service.createPost(
                title,
                description,
         id,
         postImage,
         parsedTags,
         location,
         null
            );
        } catch (createError) {
            // The upload already succeeded; remove the object so a failed DB
            // write does not leave orphaned media behind.
            if (postImage && this.mediaService?.deleteObject) {
                try {
             await this.mediaService.deleteObject({
          path: postImage,
          userId: req.supabaseUserId,
          userToken,
             });
                } catch (cleanupError) {
             console.error("Post media cleanup failed:", cleanupError?.name ?? "UnknownError");
         }
            }
            throw createError;
        }
        const createdPostInfo = await this.service.findPost(newPost.id);
        // Return the durable storage path plus an ephemeral signed URL so the
        // creator can display the image immediately. The database stores only
        // the storage path (postImage), never a signed URL.
        const responsePost = { ...toPlainPost(createdPostInfo), postImageUrl: postImageUrl || null };
        return res.status(201).send({ postInfo: responsePost });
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
        const mediaPath = post.postImage;
        await this.service.deletePost(post);
        // Best-effort cleanup of the private Storage object so deleting a post
        // cannot leave an orphaned object. Failures are logged and reported
        // honestly (mediaDeleted: false), never as a silent success.
        let mediaDeleted = null;
        if (mediaPath) {
            mediaDeleted = false;
            if (this.mediaService?.deleteObject) {
                try {
             const userToken = req.headers.authorization?.replace(/^Bearer\s+/i, "");
             await this.mediaService.deleteObject({
                 path: mediaPath,
                 userId: req.supabaseUserId,
          userToken,
             });
             mediaDeleted = true;
                } catch (cleanupError) {
             console.error("Post media cleanup failed:", cleanupError?.name ?? "UnknownError");
         }
            }
        }
        return res.status(200).send({ message: "Post deleted.", mediaDeleted });
    }

    async like(req, res) {
        const { id } = req.user;
        const { postId } = req.params;
        const post = await this.service.findPost(postId);
        if (!post) {
            return res.status(404).send({ message: "Post not found." });
        }
        const allowed = await canViewPost(this.service, id, post, res);
        if (allowed === null) return;
        if (!allowed) {
            return res.status(403).send({ message: "Forbidden." });
        }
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
        const post = await this.service.findPost(postId);
        if (!post) {
            return res.status(404).send({ message: "Post not found." });
        }
        const allowed = await canViewPost(this.service, req.user.id, post, res);
        if (allowed === null) return;
        if (!allowed) {
            // Do not disclose reactions (and liker identities) on posts the
            // viewer is not allowed to read.
            return res.status(404).send({ message: "Post not found." });
        }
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
        const allowed = await canViewPost(this.service, userId, post, res);
        if (allowed === null) return;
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
        let result;
        try {
            result = await this.service.findSavedPosts(req.user.id, { limit, offset });
        } catch (error) {
            console.error("Saved posts visibility check failed.", {
         name: error instanceof Error ? error.name : "UnknownError",
            });
            return res.status(503).send({ message: "Saved posts privacy could not be verified." });
        }
        const { rows, count } = result;
        const posts = rows.map((row) => ({ ...row.post.toJSON(), savedAt: row.createdAt }));
        return res.status(200).send({ posts, limit, offset, total: count });
    }

    /**
     * GET /posts/:postId/media/sign — issue a short-lived signed URL for a
     * media object the viewer is authorized to see. The stored value is the
     * durable object path; the signed URL is never persisted.
     */
    async signPostMedia(req, res) {
        const post = await this.service.findPost(req.params.postId);
        if (!post) return res.status(404).send({ message: "Post not found." });
        const allowed = await canViewPost(this.service, req.user.id, post, res);
        if (allowed === null) return;
        if (!allowed) return res.status(404).send({ message: "Post not found." });
        if (!post.postImage) return res.status(400).send({ message: "This post has no media." });
        // The object path is always the post's stored path (never a client
        // supplied path). Under the owner-only Storage SELECT policy only the
        // uploader (whose folder holds the object) can sign it; post visibility
        // is necessary but not sufficient. See docs/adr/0001-media-access.md.
        const userId = req.supabaseUserId;
        if (typeof post.postImage !== "string" || !userId || !post.postImage.startsWith(`${userId}/`)) {
            return res.status(403).send({
                message: "Media from other accounts is not available yet.",
                code: "media_owner_only",
            });
        }
        const userToken = req.headers.authorization?.replace(/^Bearer\s+/i, "");
        const expiresIn = clampSignedUrlExpiresIn(req.query.expiresIn);
        try {
            const signedUrl = await this.mediaService.signUrl({
                path: post.postImage,
                expiresIn,
                userToken,
                userId,
            });
            return res.status(200).send({ url: signedUrl, expiresIn });
        } catch (signError) {
            return res.status(signError?.status ?? 502).send({
                message: signError?.message ?? "Failed to create media URL.",
            });
        }
    }
}
