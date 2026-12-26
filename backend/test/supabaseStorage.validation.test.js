import test from "node:test";
import assert from "node:assert/strict";

/**
 * Unit tests for Supabase Storage validation logic.
 * These tests do not contact Supabase — they verify MIME type validation,
 * size limits, and path construction in isolation.
 */

const MAX_SIZE = 10 * 1024 * 1024; // 10 MB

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

function validateFile({ mimetype, size }) {
    if (!mimetype) {
        const error = new Error("No file provided.");
        error.status = 400;
        throw error;
    }
    if (size > MAX_SIZE) {
        const error = new Error("File too large.");
        error.status = 413;
        throw error;
    }
    const ext = ALLOWED_MIME.get(mimetype);
    if (!ext) {
        const error = new Error("Unsupported media type.");
        error.status = 415;
        throw error;
    }
    return ext;
}

function mediaTypeFor(mimetype) {
    if (mimetype.startsWith("image/")) return "image";
    if (mimetype.startsWith("video/")) return "video";
    if (mimetype.startsWith("audio/")) return "audio";
    return "unknown";
}

function storagePath(userId, mimetype) {
    const ext = ALLOWED_MIME.get(mimetype);
    return `${userId}/${crypto.randomUUID()}${ext}`;
}

test("supabase storage validation: accepts valid image MIME types", () => {
    for (const [mime, ext] of ALLOWED_MIME) {
        if (!mime.startsWith("image/")) continue;
        const result = validateFile({ mimetype: mime, size: 1024 });
        assert.equal(result, ext);
    }
});

test("supabase storage validation: accepts valid video MIME types", () => {
    for (const [mime, ext] of ALLOWED_MIME) {
        if (!mime.startsWith("video/")) continue;
        const result = validateFile({ mimetype: mime, size: 1024 });
        assert.equal(result, ext);
    }
});

test("supabase storage validation: accepts valid audio MIME types", () => {
    for (const [mime, ext] of ALLOWED_MIME) {
        if (!mime.startsWith("audio/")) continue;
        const result = validateFile({ mimetype: mime, size: 1024 });
        assert.equal(result, ext);
    }
});

test("supabase storage validation: rejects missing file", () => {
    assert.throws(
        () => validateFile({ mimetype: undefined, size: 1024 }),
        (err) => err.status === 400 && err.message === "No file provided."
    );
});

test("supabase storage validation: rejects oversized file", () => {
    assert.throws(
        () => validateFile({ mimetype: "image/jpeg", size: MAX_SIZE + 1 }),
        (err) => err.status === 413 && err.message === "File too large."
    );
});

test("supabase storage validation: accepts file at exactly max size", () => {
    const result = validateFile({ mimetype: "image/png", size: MAX_SIZE });
    assert.equal(result, ".png");
});

test("supabase storage validation: rejects unsupported MIME types", () => {
    for (const mime of ["application/pdf", "text/plain", "application/zip", "image/svg+xml"]) {
        assert.throws(
            () => validateFile({ mimetype: mime, size: 1024 }),
            (err) => err.status === 415 && err.message === "Unsupported media type."
        );
    }
});

test("supabase storage validation: rejects empty MIME type", () => {
    assert.throws(
        () => validateFile({ mimetype: "", size: 1024 }),
        (err) => err.status === 400
    );
});

test("supabase storage media type classification", () => {
    assert.equal(mediaTypeFor("image/jpeg"), "image");
    assert.equal(mediaTypeFor("video/mp4"), "video");
    assert.equal(mediaTypeFor("audio/mpeg"), "audio");
    assert.equal(mediaTypeFor("application/pdf"), "unknown");
});

test("supabase storage path construction: per-user folder with UUID", () => {
    const userId = "10000000-0000-4000-8000-000000000011";
    const path = storagePath(userId, "image/png");
    assert.ok(path.startsWith(`${userId}/`), "path must be under user folder");
    assert.ok(path.endsWith(".png"), "path must have correct extension");
    const parts = path.split("/");
    assert.equal(parts.length, 2, "path must be exactly userId/uuid.ext");
});

test("supabase storage path construction: unique UUIDs per call", () => {
    const userId = "10000000-0000-4000-8000-000000000011";
    const p1 = storagePath(userId, "image/png");
    const p2 = storagePath(userId, "image/png");
    assert.notEqual(p1, p2, "each upload must get a unique path");
});
