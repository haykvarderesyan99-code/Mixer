import express from "express";
import { AIService } from "./ai.service.js";
import { AIController } from "./ai.controller.js";
import { rateLimit } from "express-rate-limit";

export const aiRouter = express.Router();

const aiLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 30, // 30 requests per minute
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { message: "Too many AI requests. Please slow down." }
});

const service = new AIService();
const controller = new AIController(service);

aiRouter.post("/generate", aiLimiter, controller.generate);
aiRouter.post("/chat", aiLimiter, controller.generate);
