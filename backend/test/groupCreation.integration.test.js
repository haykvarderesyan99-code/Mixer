import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { Sequelize, DataTypes } from "sequelize";
import UserModel from "../src/auth/auth.model.js";
import FollowModel from "../src/follow/follow.model.js";
import BlockModel from "../src/follow/block.model.js";
import ChatModel from "../src/chat/chat.model.js";
import MemberModel from "../src/chat/member.model.js";
import MessageModel from "../src/chat/message.model.js";
import PostModel from "../src/post/post.model.js";
import PostReactionModel from "../src/post/post-reaction.model.js";
import SavedPostModel from "../src/post/saved-post.model.js";
import CommentModel from "../src/comment/comment.model.js";
import CommentReactionModel from "../src/comment/comment-reaction.model.js";
import NotificationModel from "../src/notification/notification.model.js";
import { IdentityService } from "../src/auth/identity.service.js";
import { BlockService } from "../src/follow/block.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { createGroupsRouter } from "../src/groups/groups.router.js";
import { createRequireLinkedSupabaseUser } from "../middlewares/identityAuthentication.js";
import { SAFE_USER } from "../lib/attributes.js";

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const CAROL = "33333333-3333-4333-8333-333333333333";
const DAVE = "44444444-4444-4444-8444-444444444444";
const EVE = "55555555-5555-4555-8555-555555555555";
const UNMAPPED = "66666666-6666-4666-8666-666666666666";

async function createDb() {
    const sequelize = new Sequelize({ dialect: "sqlite", storage: ":memory:", logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Follow = FollowModel(sequelize, DataTypes);
    const Block = BlockModel(sequelize, DataTypes);
    const Chat = ChatModel(sequelize, DataTypes);
    const Member = MemberModel(sequelize, DataTypes);
    const Message = MessageModel(sequelize, DataTypes);
    const Post = PostModel(sequelize, DataTypes);
    const PostReaction = PostReactionModel(sequelize, DataTypes);
    const SavedPost = SavedPostModel(sequelize, DataTypes);
    const Comment = CommentModel(sequelize, DataTypes);
    const CommentReaction = CommentReactionModel(sequelize, DataTypes);
    const Notification = NotificationModel(sequelize, DataTypes);
    const models = {
        User, Follow, Block, Chat, Member, Message,
        Post, PostReaction, SavedPost, Comment, CommentReaction, Notification,
    };
    Object.values(models).forEach((model) => {
        if (typeof model.associate === "function") model.associate(models);
    });
    await sequelize.sync();
    return { sequelize, models };
}

async function makeUser(models, { username, supabaseId, isAccountPrivate = false, isSigninAllowed = true }) {
    return models.User.create({
        username,
        password: "password",
        supabase_id: supabaseId,
        isAccountPrivate,
        isSigninAllowed,
    });
}

function createMockRpc() {
    const calls = [];
    const entries = new Map();
    let counter = 0;
    const rpc = {
        calls,
        failWith: null,
        async createGroup({ creatorId, memberIds, idempotencyKey, name }) {
            const sorted = [...new Set(memberIds)].sort();
            calls.push({ creatorId, memberIds: sorted, idempotencyKey, name });
            if (rpc.failWith) {
                const error = new Error(rpc.failWith.message ?? "RPC failed.");
                error.code = rpc.failWith.code;
                throw error;
            }
            const key = `${creatorId}\u0000${idempotencyKey}`;
            const existing = entries.get(key);
            if (existing) {
                if (existing.memberIds.join("|") !== sorted.join("|")) {
                    const error = new Error("Idempotency key already used with different members.");
                    error.code = "22023";
                    throw error;
                }
                return { chatId: existing.chatId, created: false, memberCount: existing.memberCount };
            }
            const chatId = `22222222-2222-4222-8222-${String(++counter).padStart(12, "0")}`;
            entries.set(key, { memberIds: sorted, chatId, memberCount: sorted.length });
            return { chatId, created: true, memberCount: sorted.length };
        },
    };
    return rpc;
}

function buildApp(models, rpc) {
    const identityService = new IdentityService(models.User);
    const blockService = new BlockService(models.Block, models.Follow, models.User, SAFE_USER);
    const verifyToken = async (token) => ({
        sub: token,
        role: "authenticated",
        exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const authentication = createRequireLinkedSupabaseUser({ verifyToken, identity: identityService });
    const router = createGroupsRouter({
        models,
        identityService,
        blockService,
        rpcClient: rpc,
        isAuthenticated: authentication,
    });
    const app = express();
    app.use("/groups", router);
    return app;
}

function invoke(app, { method = "POST", path = "/groups", body, token } = {}) {
    return new Promise((resolve, reject) => {
        let res;
        let settled = false;
        const finish = (error) => {
            if (settled) return;
            settled = true;
            if (error) reject(error);
            else resolve({ status: res.statusCode, body: res.body });
        };
        res = {
            statusCode: 200,
            headers: {},
            body: undefined,
            status(code) { this.statusCode = code; return this; },
            setHeader() { return this; },
            getHeader() { return undefined; },
            json(body) { this.body = body; finish(); return this; },
            send(body) { this.body = body; finish(); return this; },
            end(payload) { if (payload !== undefined) this.body = payload; finish(); },
        };
        const req = {
            method,
            url: path,
            headers: { host: "localhost", ...(token ? { authorization: `Bearer ${token}` } : {}) },
            body: body ?? {},
            httpVersion: "1.1",
            socket: {},
            aborted: false,
            complete: true,
        };
        app.handle(req, res, finish);
        setTimeout(() => finish(new Error("request timed out")), 3000);
    });
}

function createUser(overrides) {
    return { isAccountPrivate: false, isSigninAllowed: true, ...overrides };
}

test("1. authorized public participants create a group with the token-derived creator", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const bob = await makeUser(db.models, createUser({ username: "bob", supabaseId: BOB }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const response = await invoke(app, {
            body: {
                participantIds: [bob.supabase_id],
                idempotencyKey: "key-public-0001",
                name: "Study",
                // Must be ignored: the creator comes from the verified token.
                creatorId: bob.supabase_id,
            },
            token: alice.supabase_id,
        });

        assert.equal(response.status, 201);
        assert.equal(response.body.created, true);
        assert.equal(response.body.memberCount, 2);
        assert.equal(rpc.calls.length, 1);
        assert.equal(rpc.calls[0].creatorId, ALICE);
        assert.deepEqual([...rpc.calls[0].memberIds].sort(), [ALICE, BOB].sort());
        assert.equal(rpc.calls[0].idempotencyKey, "key-public-0001");
        assert.equal(rpc.calls[0].name, "Study");
    } finally {
        await db.sequelize.close();
    }
});

test("2. an approved private-profile follow is allowed", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const carol = await makeUser(db.models, createUser({ username: "carol", supabaseId: CAROL, isAccountPrivate: true }));
        await db.models.Follow.create({ from: alice.id, to: carol.id, approved: true });
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const response = await invoke(app, {
            body: { participantIds: [carol.supabase_id], idempotencyKey: "key-private-approved-0001" },
            token: alice.supabase_id,
        });

        assert.equal(response.status, 201);
        assert.equal(response.body.created, true);
        assert.deepEqual([...rpc.calls[0].memberIds].sort(), [ALICE, CAROL].sort());
    } finally {
        await db.sequelize.close();
    }
});

test("3. an unapproved or pending private-profile follow is rejected generically", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const dave = await makeUser(db.models, createUser({ username: "dave", supabaseId: DAVE, isAccountPrivate: true }));
        await db.models.Follow.create({ from: alice.id, to: dave.id, approved: false });
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const response = await invoke(app, {
            body: { participantIds: [dave.supabase_id], idempotencyKey: "key-private-pending-0001" },
            token: alice.supabase_id,
        });

        assert.equal(response.status, 403);
        assert.equal(response.body.code, "group_participant_unavailable");
        assert.equal(rpc.calls.length, 0, "no RPC call for an unauthorized participant");
    } finally {
        await db.sequelize.close();
    }
});

test("4a. a block by the requester is rejected without an RPC call", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const eve = await makeUser(db.models, createUser({ username: "eve", supabaseId: EVE }));
        await db.models.Block.create({ blockerId: alice.id, blockedId: eve.id });
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const response = await invoke(app, {
            body: { participantIds: [eve.supabase_id], idempotencyKey: "key-block-a-0001" },
            token: alice.supabase_id,
        });

        assert.equal(response.status, 403);
        assert.equal(response.body.code, "group_participant_unavailable");
        assert.equal(rpc.calls.length, 0);
    } finally {
        await db.sequelize.close();
    }
});

test("4b. a block by the participant is rejected without an RPC call", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const eve = await makeUser(db.models, createUser({ username: "eve", supabaseId: EVE }));
        await db.models.Block.create({ blockerId: eve.id, blockedId: alice.id });
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const response = await invoke(app, {
            body: { participantIds: [eve.supabase_id], idempotencyKey: "key-block-b-0001" },
            token: alice.supabase_id,
        });

        assert.equal(response.status, 403);
        assert.equal(response.body.code, "group_participant_unavailable");
        assert.equal(rpc.calls.length, 0);
    } finally {
        await db.sequelize.close();
    }
});

test("5. a missing requester identity mapping is rejected by the real auth middleware", async () => {
    const db = await createDb();
    try {
        const bob = await makeUser(db.models, createUser({ username: "bob", supabaseId: BOB }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const response = await invoke(app, {
            body: { participantIds: [bob.supabase_id], idempotencyKey: "key-unmapped-requester-0001" },
            token: UNMAPPED,
        });

        assert.equal(response.status, 403);
        assert.equal(response.body.code, "identity_not_provisioned");
        assert.equal(rpc.calls.length, 0);
    } finally {
        await db.sequelize.close();
    }
});

test("6. a missing participant mapping is rejected without an RPC call", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const response = await invoke(app, {
            body: { participantIds: [UNMAPPED], idempotencyKey: "key-unmapped-participant-0001" },
            token: alice.supabase_id,
        });

        assert.equal(response.status, 403);
        assert.equal(response.body.code, "group_participant_unavailable");
        assert.equal(rpc.calls.length, 0);
    } finally {
        await db.sequelize.close();
    }
});

test("7. a suspended requester is rejected by the real auth middleware", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE, isSigninAllowed: false }));
        const bob = await makeUser(db.models, createUser({ username: "bob", supabaseId: BOB }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const response = await invoke(app, {
            body: { participantIds: [bob.supabase_id], idempotencyKey: "key-suspended-requester-0001" },
            token: alice.supabase_id,
        });

        assert.equal(response.status, 403);
        assert.equal(response.body.code, "identity_not_provisioned");
        assert.equal(rpc.calls.length, 0);
    } finally {
        await db.sequelize.close();
    }
});

test("8. a suspended participant is rejected without an RPC call", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const bob = await makeUser(db.models, createUser({ username: "bob", supabaseId: BOB, isSigninAllowed: false }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const response = await invoke(app, {
            body: { participantIds: [bob.supabase_id], idempotencyKey: "key-suspended-participant-0001" },
            token: alice.supabase_id,
        });

        assert.equal(response.status, 403);
        assert.equal(response.body.code, "group_participant_unavailable");
        assert.equal(rpc.calls.length, 0);
    } finally {
        await db.sequelize.close();
    }
});

test("9. unauthenticated requests are rejected and RPC 42501 maps to 403", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const bob = await makeUser(db.models, createUser({ username: "bob", supabaseId: BOB }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const noToken = await invoke(app, {
            body: { participantIds: [bob.supabase_id], idempotencyKey: "key-no-token-0001" },
        });
        assert.equal(noToken.status, 401);
        assert.equal(rpc.calls.length, 0);

        rpc.failWith = { code: "42501", message: "replay by a user no longer a member" };
        const forbidden = await invoke(app, {
            body: { participantIds: [bob.supabase_id], idempotencyKey: "key-rpc-42501-0001" },
            token: alice.supabase_id,
        });
        assert.equal(forbidden.status, 403);
        assert.equal(forbidden.body.code, "group_not_authorized");
    } finally {
        await db.sequelize.close();
    }
});

test("10. a repeated idempotent request returns the same chat with created=false", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const bob = await makeUser(db.models, createUser({ username: "bob", supabaseId: BOB }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);
        const body = { participantIds: [bob.supabase_id], idempotencyKey: "key-idempotent-0001" };

        const first = await invoke(app, { body, token: alice.supabase_id });
        assert.equal(first.status, 201);
        assert.equal(first.body.created, true);

        const second = await invoke(app, { body, token: alice.supabase_id });
        assert.equal(second.status, 200);
        assert.equal(second.body.created, false);
        assert.equal(second.body.chatId, first.body.chatId);
        assert.equal(second.body.memberCount, 2);
        assert.equal(rpc.calls.length, 2);
    } finally {
        await db.sequelize.close();
    }
});

test("11. the same key with a different participant set is rejected", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const bob = await makeUser(db.models, createUser({ username: "bob", supabaseId: BOB }));
        const carol = await makeUser(db.models, createUser({ username: "carol", supabaseId: CAROL }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const first = await invoke(app, {
            body: { participantIds: [bob.supabase_id], idempotencyKey: "key-mismatch-0001" },
            token: alice.supabase_id,
        });
        assert.equal(first.status, 201);

        const second = await invoke(app, {
            body: { participantIds: [carol.supabase_id], idempotencyKey: "key-mismatch-0001" },
            token: alice.supabase_id,
        });
        assert.equal(second.status, 400);
        assert.equal(second.body.code, "group_invalid_request");
        assert.equal(second.body.chatId, undefined);
        assert.equal(rpc.calls.length, 2);
    } finally {
        await db.sequelize.close();
    }
});

test("12. identical participants with different keys create distinct groups", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const bob = await makeUser(db.models, createUser({ username: "bob", supabaseId: BOB }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const first = await invoke(app, {
            body: { participantIds: [bob.supabase_id], idempotencyKey: "key-multi-0001" },
            token: alice.supabase_id,
        });
        const second = await invoke(app, {
            body: { participantIds: [bob.supabase_id], idempotencyKey: "key-multi-0002" },
            token: alice.supabase_id,
        });

        assert.equal(first.status, 201);
        assert.equal(second.status, 201);
        assert.notEqual(first.body.chatId, second.body.chatId);
        assert.equal(rpc.calls.length, 2);
    } finally {
        await db.sequelize.close();
    }
});

test("13. direct messaging still works and is untouched by group creation", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const bob = await makeUser(db.models, createUser({ username: "bob", supabaseId: BOB }));
        const chatService = new ChatService(
            db.models.Chat,
            db.models.Member,
            db.models.User,
            db.models.Message,
            db.models.Follow,
            db.models.Block,
            SAFE_USER,
            db.sequelize,
        );
        const chat = await chatService.getChat(alice.id, bob.id);
        assert.ok(chat, "direct chat should exist");
        assert.equal(chat.members.length, 2);
        await chatService.createMessage(chat.id, alice.id, "hello direct");

        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);
        const group = await invoke(app, {
            body: { participantIds: [bob.supabase_id], idempotencyKey: "key-direct-0001" },
            token: alice.supabase_id,
        });
        assert.equal(group.status, 201);

        const messages = await chatService.getUserMessages(chat.id, bob.id);
        assert.equal(messages.messages.length, 1);
        assert.equal(messages.messages[0].text, "hello direct");
    } finally {
        await db.sequelize.close();
    }
});

test("14. RPC failure returns a generic 503 and never a false success", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const bob = await makeUser(db.models, createUser({ username: "bob", supabaseId: BOB }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        rpc.failWith = { code: "500", message: "internal Supabase failure" };
        const response = await invoke(app, {
            body: { participantIds: [bob.supabase_id], idempotencyKey: "key-rpc-failure-0001" },
            token: alice.supabase_id,
        });

        assert.equal(response.status, 503);
        assert.equal(response.body.code, "group_creation_unavailable");
        assert.equal(response.body.chatId, undefined);
        assert.equal(response.body.created, undefined);
        assert.equal(rpc.calls.length, 1);
    } finally {
        await db.sequelize.close();
    }
});

test("15. malformed participant IDs are rejected without an RPC call", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const response = await invoke(app, {
            body: { participantIds: ["not-a-uuid"], idempotencyKey: "key-invalid-participant-0001" },
            token: alice.supabase_id,
        });

        assert.equal(response.status, 400);
        assert.equal(response.body.code, "group_invalid_input");
        assert.equal(rpc.calls.length, 0);
    } finally {
        await db.sequelize.close();
    }
});

test("16. a missing or short idempotency key is rejected without an RPC call", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const bob = await makeUser(db.models, createUser({ username: "bob", supabaseId: BOB }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const missing = await invoke(app, {
            body: { participantIds: [bob.supabase_id] },
            token: alice.supabase_id,
        });
        const short = await invoke(app, {
            body: { participantIds: [bob.supabase_id], idempotencyKey: "short" },
            token: alice.supabase_id,
        });

        assert.equal(missing.status, 400);
        assert.equal(short.status, 400);
        assert.equal(rpc.calls.length, 0);
    } finally {
        await db.sequelize.close();
    }
});

test("17. groups larger than 50 members are rejected", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const participants = [];
        for (let index = 0; index < 50; index += 1) {
            const supabaseId = `0000000${index.toString(16)}-0000-4000-8000-000000000000`;
            participants.push(supabaseId);
            await makeUser(db.models, createUser({ username: `member-${index}`, supabaseId }));
        }
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const response = await invoke(app, {
            body: { participantIds: participants, idempotencyKey: "key-too-many-0001" },
            token: alice.supabase_id,
        });

        assert.equal(response.status, 400);
        assert.equal(response.body.code, "group_invalid_input");
        assert.equal(rpc.calls.length, 0);
    } finally {
        await db.sequelize.close();
    }
});

test("18. a non-array participantIds value is rejected", async () => {
    const db = await createDb();
    try {
        const alice = await makeUser(db.models, createUser({ username: "alice", supabaseId: ALICE }));
        const rpc = createMockRpc();
        const app = buildApp(db.models, rpc);

        const response = await invoke(app, {
            body: { participantIds: "not-an-array", idempotencyKey: "key-bad-shape-0001" },
            token: alice.supabase_id,
        });

        assert.equal(response.status, 400);
        assert.equal(response.body.code, "group_invalid_input");
        assert.equal(rpc.calls.length, 0);
    } finally {
        await db.sequelize.close();
    }
});

test("19. the real route table mounts /groups and enforces auth before any DB/RPC work", async () => {
    const { default: loadRoutes } = await import("../config/routes.js");
    const app = express();
    loadRoutes(app);

    // No token: the real auth gate must reject before the controller, the
    // SQLite lookups, or the Supabase RPC. A 404 here would mean /groups is
    // not mounted (the exact regression class a missing named export causes).
    const noToken = await invoke(app, {
        body: { participantIds: [BOB], idempotencyKey: "key-route-mount-001" },
    });
    assert.equal(noToken.status, 401);
    assert.equal(noToken.body.code ?? "unauthorized", "unauthorized");
});