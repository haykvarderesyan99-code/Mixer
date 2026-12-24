import express from "express";
import { AIService } from "./ai.service.js";
import { AIController } from "./ai.controller.js";
import models from "../../config/database/index.js";
import { AIConversationService } from "./ai-conversation.service.js";
import { rateLimit } from "express-rate-limit";
import { requireSupabaseUser } from "../../middlewares/supabaseAuthentication.js";
import { emitSecurityEvent } from "../../lib/securityEvents.js";

export const aiRouter = express.Router();

const aiLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 20,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) => `user:${req.user.id}`,
    validate: { keyGeneratorIpFallback: false },
    message: { message: "Too many AI requests. Please slow down." },
    handler: (req, res) => {
        emitSecurityEvent({
            severity: "medium",
            category: "rate_limit",
            actorId: req.user?.id,
            requestId: req.get("x-request-id"),
            route: req.path,
            outcome: "ai_rate_limit_exceeded",
            sourceIp: req.ip,
            rule: "ai_per_user_20_per_minute",
        });
        res.status(429).json({ message: "Too many AI requests. Please slow down." });
    },
});

const service = new AIService();
const conversationService = new AIConversationService(models.AIConversation, models.AIConversationMessage);
const controller = new AIController(service, conversationService);

aiRouter.get("/models", requireSupabaseUser, controller.models);
aiRouter.post("/generate", requireSupabaseUser, aiLimiter, controller.generate);
aiRouter.post("/chat", requireSupabaseUser, aiLimiter, controller.generate);
aiRouter.post("/stream", requireSupabaseUser, aiLimiter, controller.streamGenerate);
aiRouter.get("/conversations", requireSupabaseUser, controller.listConversations);
aiRouter.post("/conversations", requireSupabaseUser, controller.createConversation);
aiRouter.get("/conversations/:id", requireSupabaseUser, controller.getMessages);
aiRouter.delete("/conversations/:id", requireSupabaseUser, controller.deleteConversation);

