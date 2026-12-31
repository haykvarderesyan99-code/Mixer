import { clampSignedUrlExpiresIn } from "../../lib/supabaseStorage.js";

export class MediaController {
    constructor(mediaService) {
        this.mediaService = mediaService;
        this.upload = this.upload.bind(this);
        this.signUrl = this.signUrl.bind(this);
    }

    async upload(req, res) {
        const file = req.file;
        if (!file) {
            return res.status(400).send({ message: "No file provided." });
        }
        const userId = req.supabaseUserId;
        if (!userId) {
            return res.status(401).send({ message: "Authentication is required." });
        }
        const userToken = req.headers.authorization?.replace(/^Bearer\s+/i, "");
        try {
            const result = await this.mediaService.upload({
                filePath: file.path,
                mimetype: file.mimetype,
                size: file.size,
                originalName: file.originalname,
                userId,
                userToken,
            });
            return res.status(200).send(result);
        } catch (error) {
            return res.status(error?.status ?? 502).send({
                message: error?.message ?? "Media upload failed.",
            });
        }
    }

    async signUrl(req, res) {
        const { path } = req.query;
        if (!path || typeof path !== "string") {
            return res.status(400).send({ message: "Media path is required." });
        }
        const userId = req.supabaseUserId;
        if (!userId) {
            return res.status(401).send({ message: "Authentication is required." });
        }
        // Owner-only signing: the caller may sign only objects inside their own
        // per-user folder (`{supabaseUserId}/...`). Cross-user post media is
        // handled by GET /posts/:postId/media/sign, which is currently limited to
        // the media owner under the owner-only Storage RLS policy.
        // See docs/adr/0001-media-access.md.
        if (path.includes("..") || path.startsWith("/") || !path.startsWith(`${userId}/`)) {
            return res.status(403).send({
                message: "You can only sign media in your own folder.",
                code: "media_owner_only",
            });
        }
        const userToken = req.headers.authorization?.replace(/^Bearer\s+/i, "");
        const expiresIn = clampSignedUrlExpiresIn(req.query.expiresIn);
        try {
            const signedUrl = await this.mediaService.signUrl({
                path,
                expiresIn,
                userToken,
                userId,
            });
            return res.status(200).send({ url: signedUrl, expiresIn });
        } catch (error) {
            return res.status(error?.status ?? 502).send({
                message: error?.message ?? "Failed to create media URL.",
            });
        }
    }
}
