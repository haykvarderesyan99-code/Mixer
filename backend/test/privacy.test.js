import test from "node:test";
import assert from "node:assert/strict";
import { filterPrivateAccountData } from "../middlewares/privacy.js";

function createResponse() {
    let statusCode = 200;
    let body;

    const response = {
        status(code) {
            statusCode = code;
            return this;
        },
        send(value) {
            body = value;
            return this;
        },
    };

    return {
        response,
        get statusCode() {
            return statusCode;
        },
        get body() {
            return body;
        },
    };
}

async function sendProfile(followModel, userId, profile) {
    const result = createResponse();
    let nextCalled = false;
    filterPrivateAccountData(followModel)(
        { user: userId ? { id: userId } : undefined },
        result.response,
        () => {
            nextCalled = true;
        },
    );

    await result.response.send({ user: profile });
    return { ...result, nextCalled };
}

test("fails closed when private-profile visibility cannot be verified", async () => {
    const originalConsoleError = console.error;
    console.error = () => {};

    try {
        const result = await sendProfile(
            { async findOne() { throw new Error("database unavailable"); } },
            7,
            {
                id: 8,
                isAccountPrivate: true,
                posts: [{ content: "private post" }],
                followers: [{ id: 9 }],
            },
        );

        assert.equal(result.statusCode, 503);
        assert.deepEqual(result.body, {
            message: "Profile privacy could not be verified.",
        });
        assert.equal(result.nextCalled, true);
    } finally {
        console.error = originalConsoleError;
    }
});

test("redacts private-profile details for a non-follower", async () => {
    const result = await sendProfile(
        { async findOne() { return null; } },
        7,
        {
            id: 8,
            username: "private-user",
            isAccountPrivate: true,
            posts: [{ content: "private post" }],
            followers: [{ id: 9 }],
        },
    );

    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body.user.posts, []);
    assert.deepEqual(result.body.user.followers, []);
});

test("preserves private-profile details for an approved follower", async () => {
    const profile = {
        id: 8,
        username: "private-user",
        isAccountPrivate: true,
        posts: [{ content: "visible to follower" }],
    };
    const result = await sendProfile(
        { async findOne() { return { approved: true }; } },
        7,
        profile,
    );

    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body.user, profile);
});
