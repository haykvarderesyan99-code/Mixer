import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Sequelize, DataTypes } from "sequelize";
import UserModel from "../src/auth/auth.model.js";
import { IdentityService } from "../src/auth/identity.service.js";
import { applySupabaseIdentityMigration } from "../migrations/run-supabase-identity-migration.js";
import { parseSupabaseChatId, createSupabaseChatGateway } from "../lib/supabaseChatAccess.js";
import { verifySocketToken } from "../lib/socketAuth.js";
import jwt from "jsonwebtoken";

const supabaseUuid = "10000000-0000-4000-8000-000000000001";
const otherSupabaseUuid = "10000000-0000-4000-8000-000000000002";
const chatUuid = "10000000-0000-4000-8000-000000000010";

function createIsolatedDatabase() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-identity-"));
    const storage = path.join(directory, "database.sqlite");
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const User = UserModel(sequelize, DataTypes);
    return { directory, storage, sequelize, User };
}

test("identity resolution validates UUIDs and maps existing SQLite records", async () => {
    const db = createIsolatedDatabase();
    try {
        await db.sequelize.sync();
        await db.User.create({
            username: "mapped",
            password: "",
            supabase_id: supabaseUuid,
        });
        const service = new IdentityService(db.User);
        assert.equal(await service.resolveSupabaseUser("not-a-uuid"), null);
        const resolved = await service.resolveSupabaseUser(supabaseUuid);
        assert.equal(resolved.supabase_id, supabaseUuid);
        assert.equal(await service.resolveSupabaseUser("20000000-0000-4000-8000-000000000002"), null);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("provisioning is idempotent and rejects invalid/conflicting identities", async () => {
    const db = createIsolatedDatabase();
    try {
        await db.sequelize.sync();
        const service = new IdentityService(db.User);
        await assert.rejects(service.createSupabaseMappedUser("invalid"), /Invalid Supabase UUID/);
        const first = await service.createSupabaseMappedUser(supabaseUuid, { username: "alice" });
        const second = await service.createSupabaseMappedUser(supabaseUuid, { username: "alice" });
        assert.equal(first.created, true);
        assert.equal(second.created, false);
        assert.equal(first.user.id, second.user.id);
        await assert.rejects(service.linkSupabaseToLegacy(-1, supabaseUuid), /Invalid legacy user id/);
        const other = await db.User.create({ username: "bob", password: "", supabase_id: null });
        await assert.rejects(service.linkSupabaseToLegacy(other.id, supabaseUuid), /different account/);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("concurrent SQLite provisioning recovers the same winning UUID mapping", async () => {
    const db = createIsolatedDatabase();
    try {
        await db.sequelize.sync();
        const service = new IdentityService(db.User);
        const results = await Promise.all(
            Array.from({ length: 12 }, () => service.createSupabaseMappedUser(supabaseUuid, { username: "race" })),
        );
        const mapped = results.filter((result) => result.user.supabase_id === supabaseUuid);
        assert.equal(mapped.length, 12);
        assert.equal(new Set(mapped.map((result) => result.user.id)).size, 1);
        assert.equal(results.filter((result) => result.created).length, 1);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("migration preserves existing records and is repeatable on fresh and existing schemas", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-migration-"));
    const sqlite3 = (await import("sqlite3")).default;
    const storage = path.join(directory, "database.sqlite");
    await new Promise((resolve, reject) => {
        const db = new sqlite3.Database(storage, (error) => {
            if (error) return reject(error);
            db.exec(
                "create table Users (id integer primary key autoincrement, username varchar(255) not null unique, password varchar(255) not null, createdAt datetime not null, updatedAt datetime not null); insert into Users(username,password,createdAt,updatedAt) values('existing','',datetime('now'),datetime('now'));",
                (execError) => db.close((closeError) => execError ? reject(execError) : closeError ? reject(closeError) : resolve()),
            );
        });
    });
    try {
        await applySupabaseIdentityMigration(storage);
        await applySupabaseIdentityMigration(storage);
        const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
        const [rows] = await sequelize.query("select id, username, supabase_id from Users");
        assert.equal(rows.length, 1);
        assert.equal(rows[0].username, "existing");
        assert.equal(rows[0].supabase_id, null);
        // Verify unique index exists and allows multiple NULL supabase_id legacy users
        await sequelize.query(
            "insert into Users(username,password,createdAt,updatedAt) values('existing2','',datetime('now'),datetime('now'))",
        );
        await sequelize.query(
            `insert into Users(username,password,supabase_id,createdAt,updatedAt) values('mapped1','','${supabaseUuid}',datetime('now'),datetime('now'))`,
        );
        await assert.rejects(
            sequelize.query(
                `insert into Users(username,password,supabase_id,createdAt,updatedAt) values('mapped2','','${supabaseUuid}',datetime('now'),datetime('now'))`,
            ),
        );
        await sequelize.close();
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("username collision falls back cleanly without linking to existing legacy user", async () => {
    const db = createIsolatedDatabase();
    try {
        await db.sequelize.sync();
        const legacyAlice = await db.User.create({
            username: "alice",
            password: "hashed-legacy-password",
            supabase_id: null,
        });
        const service = new IdentityService(db.User);
        const result = await service.createSupabaseMappedUser(supabaseUuid, {
            username: "alice",
            firstName: "Alice",
        });

        assert.equal(result.created, true);
        assert.notEqual(result.user.id, legacyAlice.id);
        assert.equal(result.user.supabase_id, supabaseUuid);
        assert.ok(result.user.username.startsWith("supabase_"));

        const reloadedLegacy = await db.User.findByPk(legacyAlice.id);
        assert.equal(reloadedLegacy.supabase_id, null);
        assert.equal(reloadedLegacy.username, "alice");
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("unique-constraint race recovery handles matching and conflicting mocks", async () => {
    const conflictingUuid = "20000000-0000-4000-8000-000000000002";
    let findCalls = 0;
    const raceModel = {
        async findOne() {
            findCalls += 1;
            if (findCalls === 1) return null;
            return { id: 99, username: "winner", supabase_id: supabaseUuid };
        },
        async create() {
            const error = new Error("unique violation");
            error.name = "SequelizeUniqueConstraintError";
            throw error;
        },
    };
    const raceService = new IdentityService(raceModel);
    const recovered = await raceService.createSupabaseMappedUser(supabaseUuid, { username: "winner" });
    assert.equal(recovered.created, false);
    assert.equal(recovered.user.id, 99);

    let conflictCalls = 0;
    const conflictModel = {
        async findOne() {
            conflictCalls += 1;
            if (conflictCalls === 1) return null;
            return { id: 100, username: "other", supabase_id: conflictingUuid };
        },
        async create() {
            const error = new Error("unique violation");
            error.name = "SequelizeUniqueConstraintError";
            throw error;
        },
    };
    const conflictService = new IdentityService(conflictModel);
    await assert.rejects(
        conflictService.createSupabaseMappedUser(supabaseUuid, { username: "other" }),
        /different account/,
    );
});

test("resolveSupabaseUserFromLegacy enforces strict numeric IDs and isolates legacy users", async () => {
    const db = createIsolatedDatabase();
    try {
        await db.sequelize.sync();
        const unmapped = await db.User.create({
            username: "legacy-unmapped",
            password: "hashed-password",
            supabase_id: null,
        });
        const mapped = await db.User.create({
            username: "legacy-mapped",
            password: "hashed-password",
            supabase_id: supabaseUuid,
        });
        const malformed = await db.User.create({
            username: "legacy-malformed",
            password: "hashed-password",
            supabase_id: "not-a-uuid",
        });

        const service = new IdentityService(db.User);
        assert.equal(await service.resolveSupabaseUserFromLegacy(unmapped.id), null);
        const resolved = await service.resolveSupabaseUserFromLegacy(mapped.id);
        assert.equal(resolved.id, mapped.id);
        assert.equal(resolved.supabase_id, supabaseUuid);
        assert.equal(await service.resolveSupabaseUserFromLegacy(malformed.id), null);

        for (const badId of [0, -1, 1.5, "1", String(mapped.id), null, undefined]) {
            assert.equal(await service.resolveSupabaseUserFromLegacy(badId), null);
        }
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("safe linking prevents overwriting existing mappings and safe unlink prevents lockouts", async () => {
    const db = createIsolatedDatabase();
    const secondUuid = "20000000-0000-4000-8000-000000000002";
    try {
        await db.sequelize.sync();
        const service = new IdentityService(db.User);

        // Supabase-only user has empty password -> cannot be unlinked
        const provisioned = await service.createSupabaseMappedUser(supabaseUuid, { username: "supa-only" });
        await assert.rejects(
            service.unlinkSupabase(provisioned.user.id),
            /without a legacy password/,
        );

        // Legacy user with password can link, refuses overwrite with different UUID, and can safely unlink
        const legacyWithPassword = await db.User.create({
            username: "legacy-user",
            password: "bcrypt-hash-placeholder",
            supabase_id: null,
        });
        const linked = await service.linkSupabaseToLegacy(legacyWithPassword.id, secondUuid);
        assert.equal(linked.supabase_id, secondUuid);

        // Re-linking same UUID is idempotent
        const relinked = await service.linkSupabaseToLegacy(legacyWithPassword.id, secondUuid);
        assert.equal(relinked.supabase_id, secondUuid);

        // Overwriting with a different UUID is rejected
        await assert.rejects(
            service.linkSupabaseToLegacy(legacyWithPassword.id, "30000000-0000-4000-8000-000000000003"),
            /different Supabase identity/,
        );

        // Safe unlink succeeds when legacy password exists, then returns false if already unlinked
        assert.equal(await service.unlinkSupabase(legacyWithPassword.id), true);
        assert.equal(await service.unlinkSupabase(legacyWithPassword.id), false);
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("soft-deleted mapped user is not resolved and cannot be silently recreated", async () => {
    const db = createIsolatedDatabase();
    try {
        await db.sequelize.sync();
        const service = new IdentityService(db.User);
        const { user } = await service.createSupabaseMappedUser(supabaseUuid, { username: "softdel" });
        await user.destroy();

        assert.equal(await service.resolveSupabaseUser(supabaseUuid), null);
        await assert.rejects(
            service.createSupabaseMappedUser(supabaseUuid, { username: "softdel" }),
            /deactivated account/,
        );
    } finally {
        await db.sequelize.close();
        fs.rmSync(db.directory, { recursive: true, force: true });
    }
});

test("migration on a copy of local database.sqlite preserves all existing users and mappings", async (t) => {
    const sourceDb = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../data/database.sqlite");
    if (!fs.existsSync(sourceDb)) {
        t.skip("Local backend/data/database.sqlite not present (CI environment).");
        return;
    }

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-db-copy-"));
    const copyPath = path.join(directory, "database.sqlite");
    fs.copyFileSync(sourceDb, copyPath);

    try {
        const beforeSeq = new Sequelize({ dialect: "sqlite", storage: copyPath, logging: false });
        const [beforeUsers] = await beforeSeq.query("select id, username, supabase_id from Users order by id asc");
        await beforeSeq.close();

        await applySupabaseIdentityMigration(copyPath);

        const afterSeq = new Sequelize({ dialect: "sqlite", storage: copyPath, logging: false });
        const [afterUsers] = await afterSeq.query("select id, username, supabase_id from Users order by id asc");
        await afterSeq.close();

        assert.deepEqual(afterUsers, beforeUsers);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("Supabase chat IDs and sender IDs are strict UUIDs", () => {
    assert.equal(parseSupabaseChatId("10000000-0000-4000-8000-000000000010"), "10000000-0000-4000-8000-000000000010");
    assert.equal(parseSupabaseChatId("123"), null);
    assert.equal(parseSupabaseChatId(123), null);
});

test("Supabase chat gateway fails closed when membership lookup fails", async () => {
    const gateway = createSupabaseChatGateway({
        supabaseUrl: "https://mixer-test.supabase.co",
        publishableKey: "publishable-test",
        fetcher: async () => ({ ok: false, status: 503 }),
    });
    await assert.rejects(gateway.isMember({
        chatId: "10000000-0000-4000-8000-000000000010",
        userId: supabaseUuid,
        accessToken: "valid-shaped-access-token",
    }), /503/);
});

test("Supabase chat gateway requires direct participant membership and checks mutual blocks", async () => {
    const calls = [];
    let blocked = false;
    const gateway = createSupabaseChatGateway({
        supabaseUrl: "https://mixer-test.supabase.co",
        publishableKey: "publishable-test",
        isBlockedEitherWay: async (users) => { calls.push({ block: users }); return blocked; },
        fetcher: async (url) => {
            calls.push({ url });
            if (url.includes("/rest/v1/chats?")) {
                return { ok: true, status: 200, json: async () => [{
                    id: chatUuid,
                    created_by: supabaseUuid,
                    direct_participant_low: supabaseUuid,
                    direct_participant_high: otherSupabaseUuid,
                }] };
            }
            if (url.includes("/rest/v1/chat_members?")) {
                const user = new URL(url).searchParams.get("user_id")?.replace(/^eq\./, "");
                return { ok: true, status: 200, json: async () => ([supabaseUuid, otherSupabaseUuid].includes(user) ? [{ user_id: user }] : []) };
            }
            return { ok: false, status: 404, json: async () => ({}) };
        },
    });

    assert.equal(await gateway.isMember({ chatId: chatUuid, userId: supabaseUuid, accessToken: "token" }), true);
    assert.deepEqual(calls.at(-1), { block: { blockerUserId: supabaseUuid, blockedUserId: otherSupabaseUuid } });
    assert.equal(await gateway.isMember({ chatId: chatUuid, userId: supabaseUuid, accessToken: "token" }), true);
    blocked = true;
    assert.equal(await gateway.isMember({ chatId: chatUuid, userId: supabaseUuid, accessToken: "token" }), false);
    // A user outside the direct-participant pair is denied even with a stray membership row.
    assert.equal(await gateway.isMember({ chatId: chatUuid, userId: "10000000-0000-4000-8000-000000000099", accessToken: "token" }), false);
});

test("Socket.IO verification does not accept legacy HS256 application credentials", async () => {
    const secret = "legacy-test-secret-do-not-use-in-production";
    const previousSecret = process.env.JWT_SECRET;
    const previousSupabaseUrl = process.env.SUPABASE_URL;
    try {
        process.env.JWT_SECRET = secret;
        delete process.env.SUPABASE_URL;
        await assert.rejects(verifySocketToken(jwt.sign({ id: 42 }, secret)));
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
        if (previousSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = previousSupabaseUrl;
    }
});

test("database and unknown provision failures propagate", async () => {
    const model = {
        async findOne() { throw new Error("database unavailable"); },
    };
    const service = new IdentityService(model);
    await assert.rejects(service.resolveSupabaseUser(supabaseUuid), /database unavailable/);
    await assert.rejects(service.createSupabaseMappedUser(supabaseUuid), /database unavailable/);
});
