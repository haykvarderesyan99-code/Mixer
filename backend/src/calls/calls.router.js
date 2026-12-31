import express from "express";
import { createHmac, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { requireSupabaseUser } from "../../middlewares/supabaseAuthentication.js";
import { createSupabaseChatGateway } from "../../lib/supabaseChatAccess.js";
import { createBlockedUserChecker } from "../../lib/chatBlocking.js";
import models from "../../config/database/index.js";

const CallRequestSchema = z.object({
    conversationId: z.string().uuid(),
}).strict();

function extractBearer(req) {
    const match = /^Bearer\s+([^\s]+)$/i.exec(req.get("authorization") || "");
    return match ? match[1] : undefined;
}

export function createSupabaseMembershipChecker({
    supabaseUrl = process.env.SUPABASE_URL,
    publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY,
    fetcher = fetch,
    chatGateway = null,
} = {}) {
    if (chatGateway) {
        return async ({ userId, conversationId, userToken }) => {
            if (!userToken) return { configured: false, member: false };
            try {
                const member = await chatGateway.isMember({
                    chatId: conversationId,
                    userId,
                    accessToken: userToken,
                });
                return { configured: true, member: Boolean(member) };
            } catch (error) {
                if (/not configured/i.test(error instanceof Error ? error.message : "")) {
                    return { configured: false, member: false };
                }
                throw error;
            }
        };
    }

    return async ({ userId, conversationId, userToken }) => {
        if (!supabaseUrl || !publishableKey || !userToken) return { configured: false, member: false };
        const base = supabaseUrl.replace(/\/$/, "");
        const request = async (path) => {
            const response = await fetcher(`${base}/rest/v1/${path}`, {
                headers: {
                    apikey: publishableKey,
                    Authorization: `Bearer ${userToken}`,
                    Accept: "application/json",
                },
                signal: AbortSignal.timeout(5000),
            });
            if (!response.ok) throw new Error(`Membership lookup failed (${response.status}).`);
            return await response.json();
        };
        const chats = await request(`chats?id=eq.${encodeURIComponent(conversationId)}&select=direct_participant_low,direct_participant_high&limit=1`);
        if (!Array.isArray(chats) || chats.length !== 1) return { configured: true, member: false };
        const low = String(chats[0].direct_participant_low ?? "").toLowerCase();
        const high = String(chats[0].direct_participant_high ?? "").toLowerCase();
        const normalizedUser = String(userId ?? "").toLowerCase();
        if (!/^[0-9a-f-]{36}$/.test(low) || !/^[0-9a-f-]{36}$/.test(high) || !/^[0-9a-f-]{36}$/.test(normalizedUser) || (normalizedUser !== low && normalizedUser !== high)) {
            return { configured: true, member: false };
        }
        const rows = await request(`chat_members?chat_id=eq.${encodeURIComponent(conversationId)}&user_id=eq.${encodeURIComponent(normalizedUser)}&select=user_id&limit=1`);
        return { configured: true, member: Array.isArray(rows) && rows.length > 0 };
    };
}

export function createTurnCredentials({ userId, turnUrls, turnSecret, ttlSeconds = 3600, nowSec = Math.floor(Date.now() / 1000) }) {
    const ttl = Math.max(60, Math.min(86400, Number(ttlSeconds) || 3600));
    const expiresAt = nowSec + ttl;
    const username = `${expiresAt}:${userId}`;
    const credential = createHmac("sha1", turnSecret).update(username).digest("base64");
    const urls = turnUrls.split(",").map((url) => url.trim()).filter(Boolean);
    return { iceServers: [{ urls, username, credential }], ttlSeconds: ttl, expiresAt: new Date(expiresAt * 1000).toISOString() };
}

export function createLiveKitRoomToken({ userId, room, apiKey, apiSecret, ttlSeconds = 1800, nowSec = Math.floor(Date.now() / 1000) }) {
    const ttl = Math.max(60, Math.min(7200, Number(ttlSeconds) || 1800));
    const payload = {
        iss: apiKey,
        sub: userId,
        nbf: nowSec,
        exp: nowSec + ttl,
        jti: randomUUID(),
        video: { roomJoin: true, room, canPublish: true, canSubscribe: true },
    };
    return { token: jwt.sign(payload, apiSecret, { algorithm: "HS256" }), expiresAt: new Date((nowSec + ttl) * 1000).toISOString() };
}

export function createCallsRouter({
    auth = requireSupabaseUser,
    checkMembership = createSupabaseMembershipChecker(),
    getEnv = () => process.env,
} = {}) {
    const router = express.Router();
    const limiter = rateLimit({
        windowMs: 60 * 1000,
        max: 30,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        keyGenerator: (req) => `user:${req.user?.id ?? "anon"}`,
        validate: { keyGeneratorIpFallback: false },
        message: { message: "Too many call token requests. Please slow down." },
    });

    router.use(auth, express.json({ limit: "8kb" }), limiter);

    async function authorizeMember(req, res) {
        const parsed = CallRequestSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ message: "A valid conversationId UUID is required." });
            return null;
        }
        const { conversationId } = parsed.data;
        try {
            const access = await checkMembership({
                userId: req.user.id,
                conversationId,
                userToken: extractBearer(req),
            });
            if (!access.configured) {
                res.status(503).json({ message: "Call authorization is not configured." });
                return null;
            }
            if (!access.member) {
                res.status(403).json({ message: "Forbidden." });
                return null;
            }
            return conversationId;
        } catch {
            res.status(503).json({ message: "Call authorization is temporarily unavailable." });
            return null;
        }
    }

    router.post("/turn", async (req, res) => {
        const conversationId = await authorizeMember(req, res);
        if (!conversationId) return;
        const env = getEnv();
        if (!env.TURN_URLS || !env.TURN_AUTH_SECRET) {
            return res.status(503).json({ message: "TURN relay is not configured." });
        }
        const creds = createTurnCredentials({
            userId: req.user.id,
            turnUrls: env.TURN_URLS,
            turnSecret: env.TURN_AUTH_SECRET,
            ttlSeconds: env.TURN_TTL_SECONDS,
        });
        return res.status(200).json({ conversationId, ...creds });
    });

    router.post("/livekit-token", async (req, res) => {
        const conversationId = await authorizeMember(req, res);
        if (!conversationId) return;
        const env = getEnv();
        if (!env.LIVEKIT_URL || !env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET) {
            return res.status(503).json({ message: "Group calls are not configured." });
        }
        const issued = createLiveKitRoomToken({
            userId: req.user.id,
            room: `chat:${conversationId}`,
            apiKey: env.LIVEKIT_API_KEY,
            apiSecret: env.LIVEKIT_API_SECRET,
            ttlSeconds: env.LIVEKIT_TTL_SECONDS,
        });
        return res.status(200).json({
            url: env.LIVEKIT_URL,
            room: `chat:${conversationId}`,
            token: issued.token,
            expiresAt: issued.expiresAt,
        });
    });

    return router;
}

const defaultChatGateway = createSupabaseChatGateway({
    isBlockedEitherWay: createBlockedUserChecker(models),
});
export const callsRouter = createCallsRouter({
    checkMembership: createSupabaseMembershipChecker({ chatGateway: defaultChatGateway }),
});
