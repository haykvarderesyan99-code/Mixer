import test from "node:test";
import assert from "node:assert/strict";
import { createRequireChatMember } from "../src/chat/chat.router.js";

function createResponse() {
    return {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        send(body) {
            this.body = body;
            return this;
        },
    };
}

test("chat version routes reject malformed IDs and non-members", async () => {
    const checks = [];
    const middleware = createRequireChatMember({
        async isMember(chatId, userId) {
            checks.push({ chatId, userId });
            return chatId === 42 && userId === 7;
        },
    });

    for (const rawChatId of ["0", "-1", "1.5", "abc", "9007199254740992"]) {
        const req = { params: { chatId: rawChatId }, user: { id: 7 } };
        const res = createResponse();
        let nextCalled = false;
        await middleware(req, res, () => { nextCalled = true; });
        assert.equal(nextCalled, false);
        assert.equal(res.statusCode, 400);
    }

    const forbiddenReq = { params: { chatId: "43" }, user: { id: 7 } };
    const forbiddenRes = createResponse();
    let forbiddenNext = false;
    await middleware(forbiddenReq, forbiddenRes, () => { forbiddenNext = true; });
    assert.equal(forbiddenNext, false);
    assert.equal(forbiddenRes.statusCode, 403);

    const allowedReq = { params: { chatId: "42" }, user: { id: 7 } };
    const allowedRes = createResponse();
    let allowedNext = false;
    await middleware(allowedReq, allowedRes, () => { allowedNext = true; });
    assert.equal(allowedNext, true);
    assert.equal(allowedReq.chatId, 42);
    assert.deepEqual(checks.at(-1), { chatId: 42, userId: 7 });
});

test("chat version authorization fails closed on membership lookup failure", async () => {
    const middleware = createRequireChatMember({
        async isMember() {
            throw new Error("database unavailable");
        },
    });
    const req = { params: { chatId: "42" }, user: { id: 7 } };
    const res = createResponse();
    let nextCalled = false;
    await middleware(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 503);
});

test("chat version POST cannot proceed past the membership guard", async () => {
    const unauthorizedWrites = [];
    const middleware = createRequireChatMember({
        async isMember() { return false; },
    });
    const req = {
        params: { chatId: "42" },
        user: { id: 7 },
        body: { version: "unauthorized-value" },
    };
    const res = createResponse();
    await middleware(req, res, async () => {
        unauthorizedWrites.push(req.body.version);
    });
    assert.deepEqual(unauthorizedWrites, []);
    assert.equal(res.statusCode, 403);
});
