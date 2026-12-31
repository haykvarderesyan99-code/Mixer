import express from "express";
import init from "./academy.provider.js";

export const academyRouter = express.Router();

const { academyController } = init.controllers;
const { isAuthenticated } = init.middlewares;

academyRouter.use(isAuthenticated);

// GET /academy/progress — list all lesson progress for the authenticated user.
academyRouter.get("/progress", academyController.listProgress);
// GET /academy/progress/:lessonId — get progress for a single lesson.
academyRouter.get("/progress/:lessonId", academyController.getProgress);
// POST /academy/progress/:lessonId — set progress (0-100) for a lesson.
academyRouter.post("/progress/:lessonId", academyController.setProgress);
// POST /academy/complete/:lessonId — mark a lesson complete.
academyRouter.post("/complete/:lessonId", academyController.markComplete);
