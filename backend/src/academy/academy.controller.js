/**
 * Academy REST handlers. The acting user is always req.user.id (server-derived
 * from the verified Supabase token); client-supplied identities are never trusted.
 */
export class AcademyController {
    constructor(service) {
        this.service = service;
        this.listProgress = this.listProgress.bind(this);
        this.getProgress = this.getProgress.bind(this);
        this.setProgress = this.setProgress.bind(this);
        this.markComplete = this.markComplete.bind(this);
    }

    async listProgress(req, res) {
        const rows = await this.service.listProgress(req.user.id);
        return res.status(200).send({ progress: rows });
    }

    async getProgress(req, res) {
        const { lessonId } = req.params;
        const row = await this.service.getProgress(req.user.id, lessonId);
        return res.status(200).send({ progress: row || null });
    }

    async setProgress(req, res) {
        const { lessonId } = req.params;
        const { progress } = req.body;
        if (progress === undefined || progress === null) {
            return res.status(400).send({ message: "progress is required (0-100)." });
        }
        const row = await this.service.setProgress(req.user.id, lessonId, progress);
        return res.status(200).send({ progress: row });
    }

    async markComplete(req, res) {
        const { lessonId } = req.params;
        await this.service.markComplete(req.user.id, lessonId);
        return res.status(200).send({ completed: true });
    }
}
