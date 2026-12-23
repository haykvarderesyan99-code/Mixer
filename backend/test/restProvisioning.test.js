import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import express from "express";
import jwt from "jsonwebtoken";
import { Sequelize, DataTypes } from "sequelize";
import UserModel from "../src/auth/auth.model.js";
import { IdentityService } from "../src/auth/identity.service.js";
import { createSupabaseProvisionRouter } from "../src/auth/auth.router.js";
import { requireSupabaseUser } from "../middlewares/supabaseAuthentication.js";
import { createRequireLinkedSupabaseUser } from "../middlewares/identityAuthentication.js";

const supabaseUuid = "10000000-0000-4000-8000-000000000001";

function requestUnix(socketPath, { method = "GET", requestPath = "/", authorization, body }) {
    return new Promise((resolve, reject) => {
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const request = http.request({
            socketPath,
            path: requestPath,
            method,
            headers: {
                ...(authorization ? { Authorization: authorization } : {}),
                ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
            },
        }, (response) => {
            const chunks = [];
            response.on("data", (chunk) => chunks.push(chunk));
            response.on("end", () => {
                const text = Buffer.concat(chunks).toString("utf8");
                let parsed = null;
                try { parsed = text ? JSON.parse(text) : null; } catch { }
                resolve({ status: response.statusCode, body: parsed });
            });
        });
        request.on("error", reject);
        if (payload) request.write(payload);
        request.end();
    });
}

test("real HTTP provisioning and legacy REST authentication use isolated SQLite", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-rest-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    await sequelize.sync();

    const identity = new IdentityService(User);

    const previousUrl = process.env.SUPABASE_URL;
    const previousJwtSecret = process.env.JWT_SECRET;
    const previousSupabaseJwtSecret = process.env.SUPABASE_JWT_SECRET;
    process.env.SUPABASE_URL = "https://mixer-rest.test";
    delete process.env.JWT_SECRET;
    process.env.SUPABASE_JWT_SECRET = "supabase-rest-test-hs256-secret";

    const makeSupabaseToken = ({ subject = supabaseUuid, expiresIn = 3600 } = {}) => jwt.sign(
        {
            sub: subject,
            role: "authenticated",
            aud: "authenticated",
            iss: "https://mixer-rest.test/auth/v1",
            exp: Math.floor(Date.now() / 1000) + expiresIn,
            user_metadata: { username: "rest-alice" },
        },
        process.env.SUPABASE_JWT_SECRET,
        { algorithm: "HS256" },
    );

    const app = express();
    app.use(express.json({ limit: "8kb" }));
    app.use(
        "/auth",
        createSupabaseProvisionRouter({
            auth: requireSupabaseUser,
            identity,
            limiter: (_req, _res, next) => next(),
        }),
    );
    app.get(
        "/protected",
        createRequireLinkedSupabaseUser({ identity }),
        (req, res) => {
            res.status(200).json({
                id: req.user.id,
                username: req.user.username,
                supabaseUserId: req.supabaseUserId,
            });
        },
    );

    const socketPath = path.join(directory, "http.sock");
    const server = http.createServer(app);
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(socketPath, resolve);
    });

    try {
        const supabaseToken = makeSupabaseToken();
        const first = await requestUnix(socketPath, {
            method: "POST",
            requestPath: "/auth/supabase-provision",
            authorization: `Bearer ${supabaseToken}`,
            body: { supabaseId: "00000000-0000-4000-8000-000000000099" },
        });
        assert.equal(first.status, 200);
        assert.equal(first.body.created, true);
        // Contract D3: provisioning never issues a legacy JWT.
        assert.equal(first.body.token, undefined);

        const second = await requestUnix(socketPath, {
            method: "POST",
            requestPath: "/auth/supabase-provision",
            authorization: `Bearer ${supabaseToken}`,
            body: { supabaseId: "00000000-0000-4000-8000-000000000099" },
        });
        assert.equal(second.status, 200);
        assert.equal(second.body.created, false);
        assert.equal(first.body.userId, second.body.userId);

        // Supabase bearer resolves the mapped legacy numeric id server-side.
        const protectedResult = await requestUnix(socketPath, {
            requestPath: "/protected",
            authorization: `Bearer ${supabaseToken}`,
        });
        assert.equal(protectedResult.status, 200);
        assert.equal(protectedResult.body.id, first.body.userId);
        assert.equal(protectedResult.body.supabaseUserId, supabaseUuid);

        // A legacy HS256 JWT is no longer accepted on linked REST routes.
        const legacyJwt = jwt.sign({ id: first.body.userId }, "obsolete-application-jwt-secret");
        const legacyAttempt = await requestUnix(socketPath, {
            requestPath: "/protected",
            authorization: `Bearer ${legacyJwt}`,
        });
        assert.equal(legacyAttempt.status, 401);

        // Even the obsolete application JWT secret is no longer required by this server.
        assert.equal(process.env.JWT_SECRET, undefined);

        // A valid Supabase token with no mapping fails closed with 403.
        const unmappedToken = makeSupabaseToken({
            subject: "30000000-0000-4000-8000-000000000003",
        });
        const unmappedResult = await requestUnix(socketPath, {
            requestPath: "/protected",
            authorization: `Bearer ${unmappedToken}`,
        });
        assert.equal(unmappedResult.status, 403);
        assert.equal(unmappedResult.body.code, "identity_not_provisioned");

        const invalid = await requestUnix(socketPath, {
            method: "POST",
            requestPath: "/auth/supabase-provision",
            authorization: "Bearer definitely.invalid",
        });
        assert.equal(invalid.status, 401);

        const expired = await requestUnix(socketPath, {
            method: "POST",
            requestPath: "/auth/supabase-provision",
            authorization: `Bearer ${makeSupabaseToken({ expiresIn: -60 })}`,
        });
        assert.equal(expired.status, 401);

        const concurrent = await Promise.all(
            Array.from({ length: 12 }, () => requestUnix(socketPath, {
                method: "POST",
                requestPath: "/auth/supabase-provision",
                authorization: `Bearer ${makeSupabaseToken()}`,
            })),
        );
        assert.ok(concurrent.every((result) => result.status === 200));
        assert.equal(new Set(concurrent.map((result) => result.body.userId)).size, 1);

        // Username collision with existing unmapped legacy user must not link or fail
        const legacyUser = await User.create({
            username: "legacy-alice",
            password: "hashed-legacy-password",
            supabase_id: null,
        });
        const secondSupabaseUuid = "20000000-0000-4000-8000-000000000002";
        const collisionToken = jwt.sign(
            {
                sub: secondSupabaseUuid,
                role: "authenticated",
                aud: "authenticated",
                iss: "https://mixer-rest.test/auth/v1",
                exp: Math.floor(Date.now() / 1000) + 3600,
                user_metadata: { username: "legacy-alice" },
            },
            process.env.SUPABASE_JWT_SECRET,
            { algorithm: "HS256" },
        );
        const collided = await requestUnix(socketPath, {
            method: "POST",
            requestPath: "/auth/supabase-provision",
            authorization: `Bearer ${collisionToken}`,
        });
        assert.equal(collided.status, 200);
        assert.equal(collided.body.created, true);
        assert.notEqual(collided.body.userId, legacyUser.id);
        const reloadedLegacy = await User.findByPk(legacyUser.id);
        assert.equal(reloadedLegacy.supabase_id, null);
    } finally {
        await new Promise((resolve) => server.close(resolve));
        await sequelize.close();
        fs.rmSync(directory, { recursive: true, force: true });
        if (previousUrl === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = previousUrl;
        if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousJwtSecret;
        if (previousSupabaseJwtSecret === undefined) delete process.env.SUPABASE_JWT_SECRET;
        else process.env.SUPABASE_JWT_SECRET = previousSupabaseJwtSecret;
    }
});
