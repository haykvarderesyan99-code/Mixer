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
        const userToken = req.headers.authorization?.replace(/^Bearer\s+/i, "");
        const result = await this.mediaService.upload({
            filePath: file.path,
            mimetype: file.mimetype,
            size: file.size,
            originalName: file.originalname,
            userId: req.supabaseUserId || req.user?.id,
            userToken,
        });
        return res.status(200).send(result);
    }

    async signUrl(req, res) {
        const { path } = req.query;
        if (!path || typeof path !== "string") {
            return res.status(400).send({ message: "Media path is required." });
        }
        const userToken = req.headers.authorization?.replace(/^Bearer\s+/i, "");
        const expiresIn = Number.parseInt(req.query.expiresIn, 10) || 7 * 24 * 60 * 60;
        const signedUrl = await this.mediaService.signUrl({ path, expiresIn, userToken });
        return res.status(200).send({ url: signedUrl });
    }
}
