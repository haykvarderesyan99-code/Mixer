import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { generateKeyPairSync } from "node:crypto";
import { createSocketAuthMiddleware, verifySocketToken } from "../lib/socketAuth.js";

const legacyUserId = 42;
const supabaseUserId = "10000000-0000-4000-8000-000000000001";
const supabaseUrl = "https://mixer-test.supabase.co";
const issuer = `${supabaseUrl}/auth/v1`;

function makeLegacyToken(secret, payload, options = {}) {
    return jwt.sign(
        { id: legacyUserId, ...payload },
        secret,
        { algorithm: "HS256", ...options },
    );
}

function makeSupabaseRS256Token(privateKey, claims = {}) {
    return jwt.sign(
        {
            sub: supabaseUserId,
            role: "authenticated",
            aud: "authenticated",
            iss: issuer,
            exp: Math.floor(Date.now() / 1000) + 60,
            ...claims,
        },
        privateKey,
        { algorithm: "RS256", keyid: "test-key" },
    );
}

test("rejects legacy HS256 JWTs even when the Supabase URL is not configured", async () => {
    const previousSecret = process.env.JWT_SECRET;
    const previousSupabaseUrl = process.env.SUPABASE_URL;
    try {
        process.env.JWT_SECRET = "legacy-test-secret-do-not-use-in-production";
        delete process.env.SUPABASE_URL;

        const token = makeLegacyToken(process.env.JWT_SECRET, {});
        await assert.rejects(verifySocketToken(token));
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
        if (previousSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = previousSupabaseUrl;
    }
});

test("accepts a valid Supabase RS256 JWT with UUID sub when Supabase is configured", async () => {
    const previousSupabaseUrl = process.env.SUPABASE_URL;
    try {
        process.env.SUPABASE_URL = supabaseUrl;

        const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
        const token = makeSupabaseRS256Token(privateKey);

        const result = await verifySocketToken(token, {
            signingKeyResolver: async () => publicKey,
        });

        assert.equal(result.authType, "supabase");
        assert.equal(result.userId, supabaseUserId);
    } finally {
        if (previousSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = previousSupabaseUrl;
    }
});

test("rejects an empty or missing token", async () => {
    for (const token of [undefined, null, "", "   "]) {
        await assert.rejects(verifySocketToken(token));
    }
});

test("rejects a token that is too long", async () => {
    await assert.rejects(verifySocketToken("x".repeat(8193)));
});

test("rejects an invalid legacy JWT signature", async () => {
    const previousSecret = process.env.JWT_SECRET;
    try {
        process.env.JWT_SECRET = "legacy-test-secret-do-not-use-in-production";
        await assert.rejects(verifySocketToken("definitely.not.a.valid.token"));
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
    }
});

test("rejects an expired legacy JWT", async () => {
    const previousSecret = process.env.JWT_SECRET;
    try {
        process.env.JWT_SECRET = "legacy-test-secret-do-not-use-in-production";
        const token = makeLegacyToken(
            process.env.JWT_SECRET,
            {},
            { expiresIn: 0 },
        );
        await assert.rejects(verifySocketToken(token));
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
    }
});

test("never falls back to application HS256 when Supabase verification is unavailable", async () => {
    const previousSecret = process.env.JWT_SECRET;
    const previousSupabaseUrl = process.env.SUPABASE_URL;
    try {
        process.env.JWT_SECRET = "legacy-test-secret-do-not-use-in-production";
        process.env.SUPABASE_URL = supabaseUrl;

        const token = makeLegacyToken(process.env.JWT_SECRET, {});
        await assert.rejects(verifySocketToken(token));
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
        if (previousSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = previousSupabaseUrl;
    }
});

test("prefers Supabase JWT over legacy JWT when both are configured", async () => {
    const previousSecret = process.env.JWT_SECRET;
    const previousSupabaseUrl = process.env.SUPABASE_URL;
    try {
        process.env.JWT_SECRET = "legacy-test-secret-do-not-use-in-production";
        process.env.SUPABASE_URL = supabaseUrl;

        const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
        const token = makeSupabaseRS256Token(privateKey);

        const result = await verifySocketToken(token, {
            signingKeyResolver: async () => publicKey,
        });

        assert.equal(result.authType, "supabase");
        assert.equal(result.userId, supabaseUserId);
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
        if (previousSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = previousSupabaseUrl;
    }
});

test("rejects a Supabase JWT with invalid claims when Supabase is configured", async () => {
    const previousSupabaseUrl = process.env.SUPABASE_URL;
    try {
        process.env.SUPABASE_URL = supabaseUrl;

        const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
        // Wrong role claim
        const token = makeSupabaseRS256Token(privateKey, { role: "service_role" });

        await assert.rejects(verifySocketToken(token, {
            signingKeyResolver: async () => {
                const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
                return publicKey;
            },
        }));
    } finally {
        if (previousSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = previousSupabaseUrl;
    }
});

test("rejects a Supabase JWT when JWKS key is unavailable", async () => {
    const previousSupabaseUrl = process.env.SUPABASE_URL;
    try {
        process.env.SUPABASE_URL = supabaseUrl;

        const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
        const token = makeSupabaseRS256Token(privateKey);

        await assert.rejects(
            verifySocketToken(token, {
                signingKeyResolver: async () => {
                    throw new Error("JWKS unavailable");
                },
            }),
        );
    } finally {
        if (previousSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = previousSupabaseUrl;
    }
});

test("createSocketAuthMiddleware enforces canonical Supabase UUID and rejects unmapped legacy users", async () => {
    const middleware = createSocketAuthMiddleware({
        async verifyToken(token) {
            if (token === "supa-token") return { authType: "supabase", userId: supabaseUserId.toUpperCase() };
            if (token === "legacy-mapped") return { authType: "legacy", userId: 7 };
            throw new Error("Invalid token");
        },
    });

    const runMiddleware = (token) => new Promise((resolve) => {
        const socket = { handshake: { auth: { token } }, data: {} };
        middleware(socket, (err) => resolve({ err, socket }));
    });

    const supaRes = await runMiddleware("supa-token");
    assert.equal(supaRes.err, undefined);
    assert.equal(supaRes.socket.data.authType, "supabase");
    assert.equal(supaRes.socket.data.resolvedUserId, supabaseUserId);
    assert.equal(supaRes.socket.data.accessToken, "supa-token");

    const legacyRes = await runMiddleware("legacy-mapped");
    assert.equal(legacyRes.err?.message, "Unauthorized");
    assert.equal(legacyRes.socket.data.resolvedUserId, undefined);

    const badRes = await runMiddleware("bad-token");
    assert.equal(badRes.err?.message, "Unauthorized");
});
