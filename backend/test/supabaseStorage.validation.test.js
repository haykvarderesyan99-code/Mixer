import test from "node:test";
import assert from "node:assert/strict";
import { SupabaseStorage, clampSignedUrlExpiresIn } from "../lib/supabaseStorage.js";

/**
 * Unit tests for the real Supabase Storage module (no network): MIME/size
 * validation, signed-URL lifetime clamping, path ownership checks and request
 * construction. `fetch` is mocked; no Supabase project is contacted.
 */

function withStorageEnv(fn) {
    const previous = {
        url: process.env.SUPABASE_URL,
        key: process.env.SUPABASE_PUBLISHABLE_KEY,
        anon: process.env.SUPABASE_ANON_KEY,
        fetch: globalThis.fetch,
    };
    process.env.SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";
    delete process.env.SUPABASE_ANON_KEY;
    return Promise.resolve()
        .then(fn)
        .finally(() => {
            globalThis.fetch = previous.fetch;
            if (previous.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = previous.url;
            if (previous.key === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY; else process.env.SUPABASE_PUBLISHABLE_KEY = previous.key;
            if (previous.anon === undefined) delete process.env.SUPABASE_ANON_KEY; else process.env.SUPABASE_ANON_KEY = previous.anon;
        });
}

test("SupabaseStorage.validateMime accepts the allowlisted image/video/audio types", () => {
    return withStorageEnv(() => {
        const storage = new SupabaseStorage({ userToken: "t" });
        for (const [mime, ext] of [
            ["image/jpeg", ".jpg"],
            ["image/png", ".png"],
            ["image/webp", ".webp"],
            ["image/gif", ".gif"],
            ["video/mp4", ".mp4"],
            ["video/webm", ".webm"],
            ["audio/mpeg", ".mp3"],
            ["audio/wav", ".wav"],
            ["audio/ogg", ".ogg"],
        ]) {
            assert.equal(storage.validateMime(mime), ext);
        }
    });
});

test("SupabaseStorage.validateMime rejects unsupported types with 415", () => {
    return withStorageEnv(() => {
        const storage = new SupabaseStorage({ userToken: "t" });
        for (const mime of ["application/pdf", "text/plain", "application/zip", "image/svg+xml", "", undefined]) {
            assert.throws(
                () => storage.validateMime(mime),
                (error) => error.status === 415 && /Unsupported media type/.test(error.message),
                `expected ${String(mime)} to be rejected`,
            );
        }
    });
});

test("SupabaseStorage.validateSize enforces the 10 MiB limit", () => {
    return withStorageEnv(() => {
        const storage = new SupabaseStorage({ userToken: "t" });
        assert.equal(SupabaseStorage.maxSize(), 10 * 1024 * 1024);
        storage.validateSize(10 * 1024 * 1024);
        assert.throws(
            () => storage.validateSize(10 * 1024 * 1024 + 1),
            (error) => error.status === 413 && /File too large/.test(error.message),
        );
    });
});

test("clampSignedUrlExpiresIn keeps signed URLs short-lived (default 10m, min 60s, max 7d)", () => {
    assert.equal(SupabaseStorage.maxExpiresIn(), 60 * 60 * 24 * 7);
    assert.equal(clampSignedUrlExpiresIn(undefined), 600);
    assert.equal(clampSignedUrlExpiresIn(""), 600);
    assert.equal(clampSignedUrlExpiresIn("not-a-number"), 600);
    assert.equal(clampSignedUrlExpiresIn(0), 600);
    assert.equal(clampSignedUrlExpiresIn(-10), 600);
    assert.equal(clampSignedUrlExpiresIn("1"), 60);
    assert.equal(clampSignedUrlExpiresIn("300"), 300);
    assert.equal(clampSignedUrlExpiresIn("600"), 600);
    assert.equal(clampSignedUrlExpiresIn("3600"), 3600);
    assert.equal(clampSignedUrlExpiresIn("999999"), 60 * 60 * 24 * 7);
    assert.equal(clampSignedUrlExpiresIn("604800"), 60 * 60 * 24 * 7);
    assert.equal(clampSignedUrlExpiresIn("604801"), 60 * 60 * 24 * 7);
});

test("SupabaseStorage.signUrl builds the signed URL request and accepts absolute signed URLs", () => {
    return withStorageEnv(async () => {
        const calls = [];
        globalThis.fetch = async (url, options = {}) => {
            calls.push({ url, options });
            return {
                ok: true,
                status: 200,
                json: async () => ({ signedURL: "https://signed.example/storage/v1/object/sign/media/me/a.jpg?token=xyz" }),
            };
        };
        const storage = new SupabaseStorage({ userToken: "user-jwt" });
        const url = await storage.signUrl("11111111-1111-4111-8111-111111111111/a.jpg", 120, "11111111-1111-4111-8111-111111111111");
        assert.equal(calls.length, 1);
        assert.equal(calls[0].options.method, "POST");
        assert.ok(calls[0].url.includes("/storage/v1/object/sign/media/11111111-1111-4111-8111-111111111111/a.jpg"));
        assert.equal(calls[0].options.headers.Authorization, "Bearer user-jwt");
        assert.equal(calls[0].options.headers.apikey, "test-publishable-key");
        assert.deepEqual(JSON.parse(calls[0].options.body), { expiresIn: 120 });
        assert.equal(url, "https://signed.example/storage/v1/object/sign/media/me/a.jpg?token=xyz");
    });
});

test("SupabaseStorage.signUrl fails closed on foreign/oversized-path input and storage errors", () => {
    return withStorageEnv(async () => {
        let fetchCalls = 0;
        globalThis.fetch = async () => {
            fetchCalls += 1;
            return { ok: false, status: 403, json: async () => ({}) };
        };
        const storage = new SupabaseStorage({ userToken: "user-jwt" });
        await assert.rejects(
            storage.signUrl("other-user/a.jpg", 600, "my-user"),
            (error) => error.status === 403 && error.code === "media_path_forbidden",
        );
        await assert.rejects(
            storage.signUrl("my-user/a.jpg", 600),
            (error) => error.status === 403 && error.code === "media_path_forbidden",
        );
        await assert.rejects(
            storage.signUrl("my-user/../other/a.jpg", 600, "my-user"),
            (error) => error.status === 400 && error.code === "invalid_media_path",
        );
        await assert.rejects(
            storage.signUrl("/my-user/a.jpg", 600, "my-user"),
            (error) => error.status === 400 && error.code === "invalid_media_path",
        );
        assert.equal(fetchCalls, 0);

        await assert.rejects(
            storage.signUrl("my-user/a.jpg", 600, "my-user"),
            (error) => error.status === 403 && error.code === "storage_sign_failed",
        );
        assert.equal(fetchCalls, 1);
    });
});
