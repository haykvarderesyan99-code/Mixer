/**
 * Server-side Supabase Storage helper using native fetch (no @supabase/supabase-js dependency).
 *
 * All operations are performed on behalf of the authenticated user using their
 * Supabase access token. RLS policies enforce ownership (per-user folder).
 * The Supabase service-role key is never used or exposed.
 *
 * Configuration is read lazily on each call (not at module import time) so
 * `dotenv.config()` in the app entrypoint has already populated process.env.
 */
import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";

const MEDIA_BUCKET = "media";
const AVATARS_BUCKET = "avatars";
const MAX_SIZE = 10 * 1024 * 1024; // 10 MB
const DEFAULT_EXPIRES_IN = 60 * 60; // 1 hour
const MAX_EXPIRES_IN = 7 * 24 * 60 * 60; // 7 days

const ALLOWED_MIME = new Map([
    ["image/jpeg", ".jpg"],
    ["image/png", ".png"],
    ["image/webp", ".webp"],
    ["image/gif", ".gif"],
    ["video/mp4", ".mp4"],
    ["video/webm", ".webm"],
    ["audio/mpeg", ".mp3"],
    ["audio/wav", ".wav"],
    ["audio/ogg", ".ogg"],
]);

function config() {
    const url = String(process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
    const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY ?? "";
    if (!url || !key) {
        const error = new Error("Supabase Storage is not configured.");
        error.code = "supabase_not_configured";
        error.status = 503;
        throw error;
    }
    return { url, key };
}

function storageHeaders(userToken, anonKey) {
    return {
        Authorization: `Bearer ${userToken}`,
        apikey: anonKey,
    };
}

/** Encode each path segment but keep the folder separators intact. */
function encodePath(objectPath) {
    return String(objectPath)
        .split("/")
        .filter((segment) => segment.length > 0)
        .map((segment) => encodeURIComponent(segment))
        .join("/");
}

function storageUrl(baseUrl, bucket, objectPath) {
    return `${baseUrl}/storage/v1/object/${bucket}/${encodePath(objectPath)}`;
}

function signUrlEndpoint(baseUrl, bucket, objectPath) {
    return `${baseUrl}/storage/v1/object/sign/${bucket}/${encodePath(objectPath)}`;
}

function clampExpiresIn(value) {
    const parsed = Number.parseInt(String(value ?? ""), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_EXPIRES_IN;
    return Math.min(Math.max(parsed, 60), MAX_EXPIRES_IN);
}

function assertOwnedPath(objectPath, userId) {
    if (typeof objectPath !== "string" || !objectPath.trim() || objectPath.startsWith("/") || objectPath.includes("..")) {
        const error = new Error("Invalid media path.");
        error.status = 400;
        error.code = "invalid_media_path";
        throw error;
    }
    if (userId && !objectPath.startsWith(`${userId}/`)) {
        const error = new Error("Media path is not owned by the caller.");
        error.status = 403;
        error.code = "media_path_forbidden";
        throw error;
    }
}

export class SupabaseStorage {
    constructor({ userToken } = {}) {
        config();
        this.userToken = userToken;
    }

    validateMime(mimetype) {
        const ext = ALLOWED_MIME.get(mimetype);
        if (!ext) {
            const error = new Error("Unsupported media type.");
            error.status = 415;
            throw error;
        }
        return ext;
    }

    validateSize(size) {
        if (size > MAX_SIZE) {
            const error = new Error("File too large.");
            error.status = 413;
            throw error;
        }
    }

    async upload({ filePath, mimetype, size, originalName, userId }) {
        void originalName;
        if (!userId) {
            const error = new Error("Authenticated user is required.");
            error.status = 401;
            throw error;
        }
        const { url: baseUrl, key } = config();
        let bytes;
        try {
            this.validateSize(size);
            const ext = this.validateMime(mimetype);
            const fileName = `${userId}/${randomUUID()}${ext}`;
            bytes = await readFile(filePath);
            const response = await fetch(storageUrl(baseUrl, MEDIA_BUCKET, fileName), {
                method: "POST",
                headers: {
                    ...storageHeaders(this.userToken, key),
                    "Content-Type": mimetype,
                },
                body: bytes,
            });
            if (!response.ok) {
                const error = new Error("Media upload failed.");
                error.status = response.status === 401 || response.status === 403 ? 403 : 502;
                error.code = "storage_upload_failed";
                throw error;
            }
            // A short-lived signed URL is returned for immediate display; durable
            // references must store `path` and request a fresh signed URL later.
            const signedUrl = await this.signUrl(fileName, DEFAULT_EXPIRES_IN, userId);
            return {
                url: signedUrl,
                path: fileName,
                mediaType: mimetype.startsWith("image/")
                    ? "image"
                    : mimetype.startsWith("video/")
                        ? "video"
                        : "audio",
                size,
                filename: fileName,
            };
        } finally {
            // Always remove the staged temp file (success or failure).
            try {
                await unlink(filePath);
            } catch {
                // Ignore cleanup errors.
            }
        }
    }

    async signUrl(objectPath, expiresIn = DEFAULT_EXPIRES_IN, userId = null) {
        assertOwnedPath(objectPath, userId);
        const { url: baseUrl, key } = config();
        const response = await fetch(signUrlEndpoint(baseUrl, MEDIA_BUCKET, objectPath), {
            method: "POST",
            headers: {
                ...storageHeaders(this.userToken, key),
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ expiresIn: clampExpiresIn(expiresIn) }),
        });
        if (!response.ok) {
            const error = new Error("Failed to create signed URL.");
            error.status = response.status === 401 || response.status === 403 ? 403 : 502;
            error.code = "storage_sign_failed";
            throw error;
        }
        const data = await response.json().catch(() => null);
        const signed = data?.signedURL || data?.signedUrl;
        if (typeof signed !== "string" || !signed) {
            const error = new Error("Failed to create signed URL.");
            error.status = 502;
            error.code = "storage_sign_failed";
            throw error;
        }
        if (/^https?:\/\//i.test(signed)) return signed;
        return `${baseUrl}/storage/v1${signed.startsWith("/") ? "" : "/"}${signed}`;
    }

    static buckets() {
        return { media: MEDIA_BUCKET, avatars: AVATARS_BUCKET };
    }
    static maxSize() {
        return MAX_SIZE;
    }
    static maxExpiresIn() {
        return MAX_EXPIRES_IN;
    }
}
