import test from "node:test";
import assert from "node:assert/strict";
import { isChatMember, parseChatId } from "../lib/chatAccess.js";

test("accepts only positive safe integer chat identifiers", () => {
    assert.equal(parseChatId(4), 4);
    assert.equal(parseChatId("4"), 4);
    assert.equal(parseChatId("4.1"), null);
    assert.equal(parseChatId("0"), null);
    assert.equal(parseChatId(Number.MAX_SAFE_INTEGER + 1), null);
});

test("checks membership before protected room access", async () => {
    const requests = [];
    const memberModel = {
        async findOne(options) {
            requests.push(options);
            return options.where.userId === 8 ? { id: 1 } : null;
        },
    };

    assert.equal(await isChatMember(memberModel, 5, 8), true);
    assert.equal(await isChatMember(memberModel, 5, 9), false);
    assert.equal(await isChatMember(memberModel, 0, 9), false);
    assert.deepEqual(requests, [
        { where: { chatId: 5, userId: 8 } },
        { where: { chatId: 5, userId: 9 } },
    ]);
});
