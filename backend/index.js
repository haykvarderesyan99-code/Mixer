import express from "express";
import swaggerUI from "swagger-ui-express";
import cors from "cors";
import loadRoutes from "./config/routes.js";
import path from "path";
import SwaggerParser from "@apidevtools/swagger-parser";
import models from "./config/database/index.js";
import http from "http";
import { Server } from "socket.io";
import dotenv from "dotenv";
import fs from "fs";
import { fileURLToPath } from "url";
import { apiLimiter } from "./middlewares/rateLimiter.js";
import { createOriginPolicy } from "./lib/originPolicy.js";
import helmet from "helmet";
import { createSocketAuthMiddleware } from "./lib/socketAuth.js";
import { createSupabaseChatGateway } from "./lib/supabaseChatAccess.js";
import { createBlockedUserChecker } from "./lib/chatBlocking.js";
import { registerMixerSocketHandlers } from "./lib/socketHandlers.js";
import { runStartupMigrations } from "./migrations/run-startup-migrations.js";
import { chatService } from "./src/chat/chat.provider.js";

dotenv.config();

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
    origin: createOriginPolicy(clientOrigins, process.env.NODE_ENV !== "production"),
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

// Apply additive SQLite migrations (idempotent; safe to re-run). The ordered
// list lives in migrations/run-startup-migrations.js so a fresh database and an
// existing database end up with the same columns and indexes.
const sqliteDbPath = path.join(__dirname, "data", process.env.DB_NAME || "database.sqlite");
try {
    await runStartupMigrations(sqliteDbPath);
    console.log("SQLite migrations applied.");
} catch (migrationError) {
    // A required SQLite migration failure must prevent unsafe startup rather
    // than silently serving a stale or incomplete schema.
    await models.sequelize.close();
    throw migrationError;
}

const server = http.createServer(app);

const io = new Server(server, {
    cors: corsOptions,
    maxHttpBufferSize: 64 * 1024,
});

io.use(createSocketAuthMiddleware());

registerMixerSocketHandlers(io, {
    chatGateway: createSupabaseChatGateway({
        isBlockedEitherWay: createBlockedUserChecker(models),
    }),
    chatService,
});

server.listen(port, "127.0.0.1", () => {
    console.log(`Server started on http://127.0.0.1:${port}`);
    console.log(`API documentation: http://127.0.0.1:${port}/api`);
});
