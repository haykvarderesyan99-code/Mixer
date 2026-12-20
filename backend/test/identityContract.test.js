import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import express from "express";
import bcrypt from "bcrypt";
import { fileURLToPath } from "node:url";
import { Sequelize, DataTypes } from "sequelize";
import UserModel from "../src/auth/auth.model.js";
import { IdentityService } from "../src/auth/identity.service.js";
import { createRequireLinkedSupabaseUser } from "../middlewares/identityAuthentication.js";
import { createAccountLinkRouter } from "../src/auth/account-link.router.js";
import { InvalidAccessTokenError } from "../middlewares/supabaseAuthentication.js";

const supabaseUuid = "10000000-0000-4000-8000-000000000001";
const otherUuid = "20000000-0000-4000-8000-000000000002";

function createDatabase() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-contract-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    return { directory, storage, sequelize, User };
}

async function createLegacyUser(User, { username, password }) {
    const hash = await bcrypt.hash(password, 4);
    return User.create({ username, password: hash, supabase_id: null });
}

function createResponse() {
    return {
        statusCode: 200,
        body: undefined,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
        send(body) { this.body = body; return this; },
    };
}

function createRequest({ authorization, body, params = {} } = {}) {
    return {
        headers: { authorization },
        body,
        params,
        path: "/test",
        ip: "127.0.0.1",
        get(name) { return this.headers[name.toLowerCase()] || ""; },
    };
}

/**
 * Invoke an express-style middleware and resolve as soon as either next() is
 * called or the middleware writes a response body (status/json/send).
 */
function runMiddleware(middleware, req) {
    const res = createResponse();
    return new Promise((resolve) => {
        let settled = false;
        const finish = (nextCalled) => {
            if (settled) return;
            settled = true;
            resolve({ req, res, nextCalled });
        };
        middleware(req, res, () => finish(true));
        const poll = () => {
            if (res.body !== undefined) return finish(false);
            if (!settled) setTimeout(poll, 5);
        };
        setTimeout(poll, 0);
    });
}

test("requireLinkedSupabaseUser fails closed with 401/403 and succeeds with numeric legacy id", async () => {
    const db = createDatabase();
    try {
        await db.sequelize.sync();
        const identity = new IdentityService(db.User);
        const mapped = await db.User.create({
            username: "mapped",
            password: "",
            supabase_id: supabaseUuid,
        });

        const verifyToken = async (token) => {
            if (token === "mapped-token") {
                return { sub: supabaseUuid, role: "authenticated", aud: "authenticated", exp: 9999999999 };
            }
            if (token === "unmapped-token") {
                return { sub: otherUuid, role: "authenticated", aud: "authenticated", exp: 9999999999 };
            }
            throw new InvalidAccessTokenError("invalid");
        };
        const middleware = createRequireLinkedSupabaseUser({ identity, verifyToken });

        const missing = await runMiddleware(middleware, createRequest({}));
        assert.equal(missing.res.statusCode, 401);

        const invalid = await runMiddleware(middleware, createRequest({ authorization: "Bearer bad-token" }));
        assert.equal(invalid.res.statusCode, 401);

        const unmapped = await runMiddleware(
            middleware,
            createRequest({ authorization: "Bearer unmapped-token" }),
        );
        assert.equal(unmapped.res.statusCode, 403);
        assert.equal(unmapped.res.body.code, "identity_not_provisioned");

        const ok = await runMiddleware(
            middleware,
            createRequest({ authorization: "Bearer mapped-token" }),
        );
        assert.equal(ok.nextCalled, true);
        assert.equal(ok.req.user.id, mapped.id);
        assert.equal(ok.req.user.supabase_id, supabaseUuid);
        assert.equal(ok.req.supabaseUserId, supabaseUuid);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("POST /auth/link requires the legacy password and never overwrites another mapping", async () => {
    const db = createDatabase();
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-link-http-"));
    try {
        await db.sequelize.sync();
        const identity = new IdentityService(db.User);
        const legacy = await createLegacyUser(db.User, { username: "returning", password: "legacy-secret" });
        const authService = {
            foundByUsername: (username) => db.User.findOne({ where: { username } }),
            checkPassword: (password, hash) => bcrypt.compare(password, hash),
        };

        let currentUuid = supabaseUuid;
        const router = createAccountLinkRouter({
            auth: (req, _res, next) => { req.user = { id: currentUuid }; next(); },
            identity,
            authService,
            limiter: (_req, _res, next) => next(),
        });

        const socketPath = path.join(directory, "http.sock");
        const app = express();
        app.use(express.json());
        app.use("/auth", router);
        const server = http.createServer(app);
        await new Promise((resolve, reject) => {
            server.once("error", reject);
            server.listen(socketPath, resolve);
        });

        const request = (method, requestPath, body) => new Promise((resolve, reject) => {
            const payload = body === undefined ? undefined : JSON.stringify(body);
            const req = http.request({
                socketPath,
                path: requestPath,
                method,
                headers: payload
                    ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
                    : {},
            }, (res) => {
                const chunks = [];
                res.on("data", (chunk) => chunks.push(chunk));
                res.on("end", () => {
                    const text = Buffer.concat(chunks).toString("utf8");
                    resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null });
                });
            });
            req.on("error", reject);
            if (payload) req.write(payload);
            req.end();
        });

        try {
            const wrongPassword = await request("POST", "/auth/link", { username: "returning", password: "nope" });
            assert.equal(wrongPassword.status, 401);
            assert.equal((await db.User.findByPk(legacy.id)).supabase_id, null);

            const unknownUser = await request("POST", "/auth/link", { username: "ghost", password: "whatever" });
            assert.equal(unknownUser.status, 401);

            const missingBody = await request("POST", "/auth/link", { username: "returning" });
            assert.equal(missingBody.status, 400);

            const linked = await request("POST", "/auth/link", { username: "returning", password: "legacy-secret" });
            assert.equal(linked.status, 200);
            assert.equal(linked.body.linked, true);
            assert.equal(linked.body.userId, legacy.id);
            assert.equal((await db.User.findByPk(legacy.id)).supabase_id, supabaseUuid);

            // Re-linking the same pair is idempotent.
            const again = await request("POST", "/auth/link", { username: "returning", password: "legacy-secret" });
            assert.equal(again.status, 200);
            assert.equal(again.body.created, false);

            // Another identity cannot take over an already linked legacy row.
            currentUuid = otherUuid;
            const conflict = await request("POST", "/auth/link", { username: "returning", password: "legacy-secret" });
            assert.equal(conflict.status, 409);
            assert.equal((await db.User.findByPk(legacy.id)).supabase_id, supabaseUuid);

            // Unlink: the mapped row has a legacy password, so it is allowed.
            currentUuid = supabaseUuid;
            const unlink = await request("POST", "/auth/unlink");
            assert.equal(unlink.status, 200);
            assert.equal((await db.User.findByPk(legacy.id)).supabase_id, null);

            // Unlinking again reports no linked account.
            const unlinkAgain = await request("POST", "/auth/unlink");
            assert.equal(unlinkAgain.status, 404);
        } finally {
            await new Promise((resolve) => server.close(resolve));
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("linking moves an auto-provisioned placeholder mapping but never steals a populated account", async () => {
    const db = createDatabase();
    try {
        await db.sequelize.sync();
        const identity = new IdentityService(db.User);
        const legacy = await createLegacyUser(db.User, { username: "olduser", password: "legacy-secret" });

        // Auto-provisioned placeholder for this UUID (empty legacy password).
        const { user: placeholder } = await identity.createSupabaseMappedUser(supabaseUuid, {
            username: "placeholder",
        });

        const authService = {
            foundByUsername: (username) => db.User.findOne({ where: { username } }),
            checkPassword: (password, hash) => bcrypt.compare(password, hash),
        };
        const router = createAccountLinkRouter({
            auth: (req, _res, next) => { req.user = { id: supabaseUuid }; next(); },
            identity,
            authService,
            limiter: (_req, _res, next) => next(),
        });

        const handle = async (requestBody) => {
            const layer = router.stack.find(
                (entry) => entry.route?.path === "/link" && entry.route.methods.post,
            );
            const handler = layer.route.stack[layer.route.stack.length - 1].handle;
            const req = createRequest({ body: requestBody });
            req.user = { id: supabaseUuid };
            const res = createResponse();
            await handler(req, res, () => {});
            return res;
        };

        const linked = await handle({ username: "olduser", password: "legacy-secret" });
        assert.equal(linked.statusCode, 200);
        assert.equal(linked.body.userId, legacy.id);

        assert.equal((await db.User.findByPk(placeholder.id)).supabase_id, null);
        assert.equal((await db.User.findByPk(legacy.id)).supabase_id, supabaseUuid);

        // A legacy row already linked to a different UUID must not be stolen by
        // transferring another placeholder's mapping onto it.
        const secondLegacy = await createLegacyUser(db.User, { username: "otheruser", password: "other-secret" });
        await identity.linkSupabaseToLegacy(secondLegacy.id, otherUuid);
        const thirdUuid = "30000000-0000-4000-8000-000000000003";
        const { user: thirdPlaceholder } = await identity.createSupabaseMappedUser(thirdUuid, {
            username: "placeholder3",
        });
        await assert.rejects(
            identity.transferSupabaseMappingFromPlaceholder(thirdPlaceholder.id, secondLegacy.id, thirdUuid),
            /different Supabase identity/,
        );
        assert.equal((await db.User.findByPk(secondLegacy.id)).supabase_id, otherUuid);
        assert.equal((await db.User.findByPk(thirdPlaceholder.id)).supabase_id, thirdUuid);

        // A mapped placeholder cannot be unlinked (no legacy password).
        await assert.rejects(identity.unlinkSupabase(thirdPlaceholder.id), /without a legacy password/);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("provisioning router source never mints a legacy JWT (D3 guard)", () => {
    const routerPath = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../src/auth/auth.router.js",
    );
    const source = fs.readFileSync(routerPath, "utf8");
    assert.equal(source.includes("generateToken"), false);
    assert.equal(/^\s*token,\s*$/m.test(source), false);
});

test("requireLinkedSupabaseUser ignores any client-asserted legacy identity (fail closed)", async () => {
    const db = createDatabase();
    try {
        await db.sequelize.sync();
        const identity = new IdentityService(db.User);
        await db.User.create({
            username: "mapped",
            password: "",
            supabase_id: supabaseUuid,
        });

        const verifyToken = async (token) => {
            if (token === "mapped-token") {
                return { sub: supabaseUuid, role: "authenticated", aud: "authenticated", exp: 9999999999 };
            }
            throw new InvalidAccessTokenError("invalid");
        };
        const middleware = createRequireLinkedSupabaseUser({ identity, verifyToken });

        // A caller forges legacy user ids (e.g. id=1, the first SQLite row) in
        // headers, query or body. Identity must come only from the verified
        // Supabase token, never from the request.
        const spoofAttempts = [
            { authorization: "Bearer mapped-token", extraHeaders: { "x-legacy-user-id": "1" } },
            { authorization: "Bearer mapped-token", body: { userId: 1, legacyId: 1 } },
            { authorization: "Bearer mapped-token", params: { userId: "1" } },
        ];
        for (const extra of spoofAttempts) {
            const req = createRequest(extra);
            if (extra.extraHeaders) Object.assign(req.headers, extra.extraHeaders);
            const result = await runMiddleware(middleware, req);
            assert.equal(result.nextCalled, true, "valid Supabase token must authenticate");
            assert.equal(req.user.username, "mapped");
            assert.equal(req.supabaseUserId, supabaseUuid);
        }

        // Invalid Supabase token plus a plausible legacy id still fails closed.
        const forged = await runMiddleware(
            middleware,
            createRequest({ authorization: "Bearer bad-token", body: { userId: 1 } }),
        );
        assert.equal(forged.res.statusCode, 401);
        assert.equal(forged.nextCalled, false);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});
