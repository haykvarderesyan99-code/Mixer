import express from "express";
import swaggerUI from "swagger-ui-express";
import cors from "cors";
import loadRoutes from "./config/routes.js";
import path from "path";
import SwaggerParser from "@apidevtools/swagger-parser";
import models from "./config/database/index.js";
import http from "http";
import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import dotenv from "dotenv";
import fs from "fs";
import { fileURLToPath } from "url";
import { apiLimiter } from "./middlewares/rateLimiter.js";
import helmet from "helmet";
import { isChatMember, parseChatId } from "./lib/chatAccess.js";

dotenv.config();

if (!process.env.JWT_SECRET && process.env.NODE_ENV !== "production") {
    process.env.JWT_SECRET = randomBytes(32).toString("hex");
    console.warn("JWT_SECRET is not set; generated an ephemeral development-only secret.");
}

if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET must be configured when NODE_ENV=production.");
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 4002;
const defaultClientOrigins = [
    "http://localhost:5173",
    "http://localhost:5174",
    "http://localhost:4173",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",
    "http://127.0.0.1:4173",
];
const clientOrigins = (process.env.CLIENT_ORIGIN || defaultClientOrigins.join(","))
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
const corsOptions = {
    origin(origin, callback) {
        if (!origin) return callback(null, true);

        if (clientOrigins.includes(origin)) return callback(null, true);

        try {
            const { hostname } = new URL(origin);
            if (hostname === "localhost" || hostname === "127.0.0.1") {
                return callback(null, true);
            }
        } catch {
            // ignore invalid origins
        }

        return callback(new Error("Origin is not allowed by CORS"));
    },
    credentials: true,
};

const app = express();

app.use(cors(corsOptions));
app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
}));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb", parameterLimit: 100 }));
app.use(apiLimiter);
fs.mkdirSync(path.join(__dirname, "public", "uploads"), { recursive: true });

app.use("/uploads", (req, res, next) => {
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    next();
}, express.static(path.join(__dirname, "public", "uploads")));
app.get("/health", (_req, res) => res.status(200).send({ status: "ok" }));
loadRoutes(app);

app.use((error, _req, res, _next) => {
    if (error?.name === "SequelizeUniqueConstraintError") {
        return res.status(409).send({ message: "That value is already in use." });
    }

    if (error?.code === "LIMIT_FILE_SIZE" || error?.type === "entity.too.large") {
        return res.status(413).send({ message: "Request or upload is too large." });
    }
    if (error?.status === 415) {
        return res.status(415).send({ message: "Unsupported file type." });
    }
    if (error?.type === "entity.parse.failed") {
        return res.status(400).send({ message: "Request body is invalid." });
    }

    console.error("Unhandled backend error.", {
        name: error instanceof Error ? error.name : "UnknownError",
        code: error?.code,
    });
    return res.status(500).send({ message: "An unexpected server error occurred." });
});

const openapiPath = path.join(__dirname, "docs", "openapi.yaml");
const bundledSpec = await SwaggerParser.bundle(openapiPath);

app.use("/api", swaggerUI.serve, swaggerUI.setup(bundledSpec));

// Sync database - use { force: false } in production
// Only creates tables if they don't exist
await models.sequelize.sync();

const server = http.createServer(app);

const io = new Server(server, {
    cors: corsOptions,
    maxHttpBufferSize: 64 * 1024,
});

io.use((socket, next) => {
    try {
        const token =
            socket.handshake.auth && socket.handshake.auth.token
                ? String(socket.handshake.auth.token)
                : "";

        if (!token || token.length > 8192) return next(new Error("Unauthorized"));

        const secret = process.env.JWT_SECRET;
        if (!secret) return next(new Error("Server misconfigured"));

        const payload = jwt.verify(token, secret);
        const userId = payload && payload.id ? Number(payload.id) : 0;

        if (!Number.isSafeInteger(userId) || userId <= 0) return next(new Error("Unauthorized"));

        socket.data.userId = userId;
        next();
    } catch {
        next(new Error("Unauthorized"));
    }
});

io.on("connection", (socket) => {
    const userId = Number(socket.data.userId);
    let messageWindowStartedAt = Date.now();
    let messagesInWindow = 0;

    const memberOfChat = async (chatId) => {
        try {
            return await isChatMember(models.Member, chatId, userId);
        } catch (error) {
            console.error("Socket chat membership check failed.", {
                name: error instanceof Error ? error.name : "UnknownError",
            });
            socket.emit("dm:error", { message: "Chat access could not be verified." });
            return false;
        }
    };

    socket.on("call:join", async (data) => {
        const chatId = parseChatId(data?.room);
        if (!chatId || !(await memberOfChat(chatId))) return;
        const room = String(chatId);
        const safeRoom = `call:${chatId}`;
        const existingPeers = io.sockets.adapter.rooms.get(safeRoom);
        socket.join(safeRoom);
        if (existingPeers && existingPeers.size > 0) {
            socket.to(safeRoom).emit("call:peer-joined", { room });
        }
    });

    socket.on("call:leave", async (data) => {
        const chatId = parseChatId(data?.room);
        if (!chatId || !(await memberOfChat(chatId))) return;
        socket.leave(`call:${chatId}`);
    });

    for (const event of ["call:invite", "call:offer", "call:answer", "call:ice-candidate", "call:hangup"]) {
        socket.on(event, async (data) => {
            if (!data || typeof data !== "object" || Array.isArray(data)) return;
            const chatId = parseChatId(data.room);
            if (!chatId || !(await memberOfChat(chatId))) return;
            socket.to(`call:${chatId}`).emit(event, {
                ...data,
                room: String(chatId),
                from: userId,
            });
        });
    }

    socket.on("dm:join", async (data) => {
        const chatId = parseChatId(data?.chatId);
        if (!chatId || !(await memberOfChat(chatId))) return;
        socket.join(`chat:${chatId}`);
    });

    socket.on("dm:leave", (data) => {
        const chatId = parseChatId(data?.chatId);
        if (!chatId) return;
        socket.leave(`chat:${chatId}`);
    });

    socket.on("dm:message:send", async (data) => {
        try {
            const chatId = parseChatId(data?.chatId);
            const text = typeof data?.text === "string" ? data.text.trim() : "";

            if (!chatId || !text || text.length > 4096) {
                socket.emit("dm:error", { message: "Message is invalid or too long." });
                return;
            }

            const now = Date.now();
            if (now - messageWindowStartedAt >= 10_000) {
                messageWindowStartedAt = now;
                messagesInWindow = 0;
            }
            messagesInWindow += 1;
            if (messagesInWindow > 20) {
                socket.emit("dm:error", { message: "Too many messages. Please slow down." });
                return;
            }

            if (!(await memberOfChat(chatId))) return;

            const saved = await models.Message.create({ chatId, userId, text });
            const messagePayload = {
                id: saved.id,
                chatId: saved.chatId,
                userId: saved.userId,
                text: saved.text,
                createdAt: saved.createdAt,
            };
            const room = `chat:${chatId}`;
            const recipients = await io.in(room).fetchSockets();
            await Promise.all(recipients.map(async (recipient) => {
                const recipientUserId = Number(recipient.data.userId);
                if (!(await isChatMember(models.Member, chatId, recipientUserId))) return;
                recipient.emit("dm:message:new", messagePayload);
            }));
        } catch {
            socket.emit("dm:error", { message: "Failed to send message." });
        }
    });
});

server.listen(port, "127.0.0.1", () => {
    console.log(`Server started on http://127.0.0.1:${port}`);
    console.log(`API documentation: http://127.0.0.1:${port}/api`);
});
