import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import createMediaService from "../src/media/media.service.js";

const SUPABASE_URL = "http://127.0.0.1:54321";
const TEST_TOKEN = "user-access-token";
const TEST_UID = "11111111-1111-4111-8111-111111111111";

function setStorageEnv() {
    const previous = {
        url: process.env.SUPABASE_URL,
        key: process.env.SUPABASE_PUBLISHABLE_KEY,
        anon: process.env.SUPABASE_ANON_KEY,
        fetch: globalThis.fetch,
    };
    process.env.SUPABASE_URL = SUPABASE_URL;
    process.env.SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";
    delete process.env.SUPABASE_ANON_KEY;
    return () => {
        globalThis.fetch = previous.fetch;
        if (previous.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = previous.url;
        if (previous.key === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY; else process.env.SUPABASE_PUBLISHABLE_KEY = previous.key;
        if (previous.anon === undefined) delete process.env.SUPABASE_ANON_KEY; else process.env.SUPABASE_ANON_KEY = previous.anon;
    };
}

function tmpFile(content = "fake-image-bytes") {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-storage-"));
    const filePath = path.join(directory, "upload.bin");
    fs.writeFileSync(filePath, content);
    return { directory, filePath };
}

function jsonResponse(status, body = {}) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
    };
}

test("media service upload: posts to the per-user folder, returns durable path and seven-day signed URL", async () => {
    const restore = setStorageEnv();
    const { directory, filePath } = tmpFile();
    const calls = [];
    globalThis.fetch = async (url, options = {}) => {
        calls.push({ url, options });
        if (options.method === "POST" && url.includes("/storage/v1/object/sign/")) {
            return jsonResponse(200, { signedURL: "/object/sign/media/signed?token=abc" });
        }
        return jsonResponse(200, {});
    };
    try {
        const media = createMediaService();
        const result = await media.upload({
            filePath,
            mimetype: "image/png",
            size: 16,
            originalName: "photo.png",
            userId: TEST_UID,
            userToken: TEST_TOKEN,
        });

        assert.equal(calls.length, 2, "upload + sign");
        const [uploadCall, signCall] = calls;
        assert.equal(uploadCall.options.method, "POST");
        assert.ok(uploadCall.url.startsWith(`${SUPABASE_URL}/storage/v1/object/media/${TEST_UID}/`), "object stored under the caller folder");
        assert.ok(uploadCall.url.endsWith(".png"), "extension derives from the validated MIME type");
        assert.equal(uploadCall.options.headers.Authorization, `Bearer ${TEST_TOKEN}`);
        assert.equal(uploadCall.options.headers.apikey, "test-publishable-key");
        assert.equal(uploadCall.options.headers["Content-Type"], "image/png");

        assert.equal(result.path, result.filename);
        assert.ok(result.path.startsWith(`${TEST_UID}/`));
        assert.equal(result.mediaType, "image");
        assert.equal(result.size, 16);
        // The upload-time signed URL is stored on the post (postImageUrl) so any
        // viewer can display it without re-signing; it uses the seven-day maximum.
        assert.equal(result.url, `${SUPABASE_URL}/storage/v1/object/sign/media/signed?token=abc`);

        const signBody = JSON.parse(signCall.options.body);
        assert.equal(signBody.expiresIn, 60 * 60 * 24 * 7, "upload-time signed URL lifetime is seven days");

        // The staged temp file is always removed after upload.
        assert.equal(fs.existsSync(filePath), false);
    } finally {
        restore();
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("media service upload: rejects unsupported MIME types and oversized files without contacting storage", async () => {
    const restore = setStorageEnv();
    const { directory, filePath } = tmpFile();
    let fetchCalls = 0;
    globalThis.fetch = async () => { fetchCalls += 1; return jsonResponse(200, {}); };
    try {
        const media = createMediaService();
        await assert.rejects(
            media.upload({ filePath, mimetype: "application/pdf", size: 10, originalName: "x.pdf", userId: TEST_UID, userToken: TEST_TOKEN }),
            (error) => error.status === 415 && /Unsupported media type/.test(error.message),
        );
        await assert.rejects(
            media.upload({ filePath, mimetype: "image/png", size: 10 * 1024 * 1024 + 1, originalName: "big.png", userId: TEST_UID, userToken: TEST_TOKEN }),
            (error) => error.status === 413 && /File too large/.test(error.message),
        );
        assert.equal(fetchCalls, 0);
        assert.equal(fs.existsSync(filePath), false, "temp file removed on validation failure");
    } finally {
        restore();
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("media service upload: requires an owning user id and maps storage failures", async () => {
    const restore = setStorageEnv();
    const { directory, filePath } = tmpFile();
    globalThis.fetch = async () => jsonResponse(403, {});
    try {
        const media = createMediaService();
        await assert.rejects(
            media.upload({ filePath, mimetype: "image/png", size: 10, originalName: "x.png", userId: null, userToken: TEST_TOKEN }),
            (error) => error.status === 401,
        );
        await assert.rejects(
            media.upload({ filePath, mimetype: "image/png", size: 10, originalName: "x.png", userId: TEST_UID, userToken: TEST_TOKEN }),
            (error) => error.status === 403 && error.code === "storage_upload_failed",
        );
    } finally {
        restore();
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("media service signUrl: enforces owner folder in code and passes clamped expiry to storage", async () => {
    const restore = setStorageEnv();
    const calls = [];
    globalThis.fetch = async (url, options = {}) => {
        calls.push({ url, options });
        return jsonResponse(200, { signedURL: "/object/sign/media/x?token=1" });
    };
    try {
        const media = createMediaService();

        // Other user's object: rejected before any storage request.
        await assert.rejects(
            media.signUrl({ path: "22222222-2222-4222-8222-222222222222/secret.jpg", expiresIn: 600, userToken: TEST_TOKEN, userId: TEST_UID }),
            (error) => error.status === 403 && error.code === "media_path_forbidden",
        );
        // Missing owner identity: fail closed.
        await assert.rejects(
            media.signUrl({ path: `${TEST_UID}/img.jpg`, expiresIn: 600, userToken: TEST_TOKEN }),
            (error) => error.status === 403 && error.code === "media_path_forbidden",
        );
        // Traversal attempt: rejected as invalid.
        await assert.rejects(
            media.signUrl({ path: `${TEST_UID}/../other/img.jpg`, expiresIn: 600, userToken: TEST_TOKEN, userId: TEST_UID }),
            (error) => error.status === 400 && error.code === "invalid_media_path",
        );
        assert.equal(calls.length, 0, "no storage request for rejected paths");

        const url = await media.signUrl({ path: `${TEST_UID}/img.jpg`, expiresIn: 999999, userToken: TEST_TOKEN, userId: TEST_UID });
        assert.equal(calls.length, 1);
        assert.ok(calls[0].url.includes(`/storage/v1/object/sign/media/${TEST_UID}/img.jpg`));
        assert.equal(calls[0].options.method, "POST");
        assert.equal(JSON.parse(calls[0].options.body).expiresIn, 60 * 60 * 24 * 7, "expiry capped at seven days");
        assert.equal(url, `${SUPABASE_URL}/storage/v1/object/sign/media/x?token=1`);
    } finally {
        restore();
    }
});

test("media service deleteObject: owner-only and treats already-absent objects as success", async () => {
    const restore = setStorageEnv();
    const calls = [];
    let nextStatus = 200;
    globalThis.fetch = async (url, options = {}) => {
        calls.push({ url, options });
        return jsonResponse(nextStatus, {});
    };
    try {
        const media = createMediaService();
        await assert.rejects(
            media.deleteObject({ path: "someone-else/img.jpg", userId: TEST_UID, userToken: TEST_TOKEN }),
            (error) => error.status === 403 && error.code === "media_path_forbidden",
        );
        await assert.rejects(
            media.deleteObject({ path: `${TEST_UID}/img.jpg`, userId: null, userToken: TEST_TOKEN }),
            (error) => error.status === 403 && error.code === "media_path_forbidden",
        );
        assert.equal(calls.length, 0);

        await media.deleteObject({ path: `${TEST_UID}/img.jpg`, userId: TEST_UID, userToken: TEST_TOKEN });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].options.method, "DELETE");
        assert.ok(calls[0].url.endsWith(`/storage/v1/object/media/${TEST_UID}/img.jpg`));

        nextStatus = 404; // already deleted upstream
        await media.deleteObject({ path: `${TEST_UID}/img.jpg`, userId: TEST_UID, userToken: TEST_TOKEN });
        assert.equal(calls.length, 2);

        nextStatus = 403;
        await assert.rejects(
            media.deleteObject({ path: `${TEST_UID}/img.jpg`, userId: TEST_UID, userToken: TEST_TOKEN }),
            (error) => error.status === 403 && error.code === "storage_delete_failed",
        );
    } finally {
        restore();
    }
});
