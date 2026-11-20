import express from "express";
import { AIService } from "./ai.service.js";
import { AIController } from "./ai.controller.js";
import { rateLimit } from "express-rate-limit";
import { requireSupabaseUser } from "../../middlewares/supabaseAuthentication.js";

export const aiRouter = express.Router();

const aiLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 20,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) => `user:${req.user.id}`,
    validate: { keyGeneratorIpFallback: false },
    message: { message: "Too many AI requests. Please slow down." },
});

const service = new AIService();
const controller = new AIController(service);

aiRouter.post("/generate", requireSupabaseUser, aiLimiter, controller.generate);
aiRouter.post("/chat", requireSupabaseUser, aiLimiter, controller.generate);

