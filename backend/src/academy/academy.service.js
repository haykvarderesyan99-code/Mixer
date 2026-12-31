/**
 * Persistent Academy lesson progress (Phase 8 — Academy/learning).
 * Progress is scoped to the authenticated user and stored server-side so it
 * survives refresh and is available cross-device via the legacy user id.
 */
export class AcademyService {
    constructor(lessonProgressModel, userModel, SAFE_USER) {
        this.lessonProgressModel = lessonProgressModel;
        this.userModel = userModel;
        this.SAFE_USER = SAFE_USER;

        this.listProgress = this.listProgress.bind(this);
        this.getProgress = this.getProgress.bind(this);
        this.setProgress = this.setProgress.bind(this);
        this.markComplete = this.markComplete.bind(this);
    }

    async listProgress(userId) {
        return await this.lessonProgressModel.findAll({
            where: { userId },
            order: [["lessonId", "ASC"]],
            attributes: ["lessonId", "progress", "completed", "completedAt"],
        });
    }

    async getProgress(userId, lessonId) {
        return await this.lessonProgressModel.findOne({
            where: { userId, lessonId },
            attributes: ["lessonId", "progress", "completed", "completedAt"],
        });
    }

    async setProgress(userId, lessonId, progress) {
        const p = Math.max(0, Math.min(100, Number(progress) || 0));
        const existing = await this.lessonProgressModel.findOne({ where: { userId, lessonId } });
        if (existing) {
            await existing.update({
                progress: p,
                completed: p >= 100,
                completedAt: p >= 100 ? new Date() : existing.completedAt,
            });
            return existing;
        }
        return await this.lessonProgressModel.create({
            userId,
            lessonId,
            progress: p,
            completed: p >= 100,
            completedAt: p >= 100 ? new Date() : null,
        });
    }

    async markComplete(userId, lessonId) {
        return await this.setProgress(userId, lessonId, 100);
    }
}
