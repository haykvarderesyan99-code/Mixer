import test from "node:test";
import assert from "node:assert/strict";
import { Sequelize, DataTypes } from "sequelize";
import UserModel from "../src/auth/auth.model.js";
import BlockModel from "../src/follow/block.model.js";
import { createBlockedUserChecker } from "../lib/chatBlocking.js";
import { createSupabaseChatGateway } from "../lib/supabaseChatAccess.js";

const alice = "20000000-0000-4000-8000-000000000001";
const bob = "20000000-0000-4000-8000-000000000002";
const carol = "20000000-0000-4000-8000-000000000003";
const chatId = "20000000-0000-4000-8000-000000000010";

test("UUID chat blocking resolves legacy user mappings and denies either direction", async () => {
    const sequelize = new Sequelize({ dialect: "sqlite", storage: ":memory:", logging: false });
    const User = UserModel(sequelize, DataTypes);
    const Block = BlockModel(sequelize, DataTypes);
    try {
        await sequelize.sync();
        const userA = await User.create({ username: "alice", password: "", supabase_id: alice });
        const userB = await User.create({ username: "bob", password: "", supabase_id: bob });
        const checker = createBlockedUserChecker({ User, Block });

        assert.equal(await checker({ blockerUserId: alice, blockedUserId: bob }), false);
        await Block.create({ blockerId: userB.id, blockedId: userA.id });
        assert.equal(await checker({ blockerUserId: alice, blockedUserId: bob }), true);
        assert.equal(await checker({ blockerUserId: bob, blockedUserId: alice }), true);
        assert.equal(await checker({ blockerUserId: alice, blockedUserId: carol }), true);
    } finally {
        await sequelize.close();
    }
});

test("chat gateway denies direct-chat access when either participant is blocked", async () => {
    const gateway = createSupabaseChatGateway({
        supabaseUrl: "https://mixer-test.supabase.co",
        publishableKey: "publishable-test",
        isBlockedEitherWay: async () => true,
        fetcher: async (url) => {
            if (url.includes("/rest/v1/chats?")) {
                return { ok: true, status: 200, json: async () => [{ id: chatId, created_by: alice, direct_participant_low: alice, direct_participant_high: bob }] };
            }
            return { ok: true, status: 200, json: async () => [{ user_id: alice }] };
        },
    });
    assert.equal(await gateway.isMember({ chatId, userId: alice, accessToken: "token" }), false);
});
