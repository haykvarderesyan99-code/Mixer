import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { generateKeyPairSync } from "node:crypto";
import {
    AuthenticationConfigurationError,
    InvalidAccessTokenError,
    createJwksKeyResolver,
    requireSupabaseUser,
    verifySupabaseAccessToken,
} from "../middlewares/supabaseAuthentication.js";

const userId = "10000000-0000-4000-8000-000000000001";
const supabaseUrl = "https://mixer-test.supabase.co";
const issuer = `${supabaseUrl}/auth/v1`;

test("verifies Supabase access tokens signed by an asymmetric key", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const token = jwt.sign(
        { sub: userId, role: "authenticated", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 60 },
        privateKey,
        { algorithm: "RS256", issuer, keyid: "test-key" },
    );

    const claims = await verifySupabaseAccessToken(token, {
        supabaseUrl,
        signingKeyResolver: async ({ kid, alg, issuer: keyIssuer }) => {
            assert.equal(kid, "test-key");
            assert.equal(alg, "RS256");
            assert.equal(keyIssuer, issuer);
            return publicKey;
        },
    });

    assert.equal(claims.sub, userId);
});

test("verifies legacy HS256 tokens only with the Supabase JWT secret", async () => {
    const token = jwt.sign(
        { sub: userId, role: "authenticated", aud: "authenticated" },
        "server-side-test-secret",
        { algorithm: "HS256", issuer, expiresIn: "1m" },
    );

    await assert.rejects(
        verifySupabaseAccessToken(token, { supabaseUrl }),
        AuthenticationConfigurationError,
    );
    const claims = await verifySupabaseAccessToken(token, {
        supabaseUrl,
        jwtSecret: "server-side-test-secret",
    });
    assert.equal(claims.sub, userId);
});

test("rejects wrong roles, audiences, and expired tokens", async () => {
    const secret = "server-side-test-secret";
    const options = { supabaseUrl, jwtSecret: secret };
    const invalidTokens = [
        jwt.sign(
            { sub: userId, role: "service_role", aud: "authenticated" },
            secret,
            { algorithm: "HS256", issuer, expiresIn: "1m" },
        ),
        jwt.sign(
            { sub: userId, role: "authenticated", aud: "other" },
            secret,
            { algorithm: "HS256", issuer, expiresIn: "1m" },
        ),
        jwt.sign(
            { sub: userId, role: "authenticated", aud: "authenticated", exp: 1 },
            secret,
            { algorithm: "HS256", issuer },
        ),
    ];

    for (const token of invalidTokens) {
        await assert.rejects(verifySupabaseAccessToken(token, options), InvalidAccessTokenError);
    }
});

test("refreshes unknown JWKS key identifiers no more than once per interval", async () => {
    let fetchCount = 0;
    const resolveKey = createJwksKeyResolver(async () => {
        fetchCount += 1;
        return { ok: true, json: async () => ({ keys: [] }) };
    });

    for (let attempt = 0; attempt < 3; attempt += 1) {
        await assert.rejects(
            resolveKey({ kid: "unknown", alg: "RS256", issuer }),
            InvalidAccessTokenError,
        );
    }

    assert.equal(fetchCount, 2);
});

test("rejects AI middleware requests without a bearer token", async () => {
    let statusCode;
    let responseBody;
    let nextCalled = false;
    const response = {
        status(code) {
            statusCode = code;
            return this;
        },
        json(body) {
            responseBody = body;
            return this;
        },
    };

    await requireSupabaseUser({ get: () => undefined }, response, () => {
        nextCalled = true;
    });

    assert.equal(statusCode, 401);
    assert.deepEqual(responseBody, { message: "Unauthorized." });
    assert.equal(nextCalled, false);
});
