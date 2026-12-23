import test from "node:test";
import assert from "node:assert/strict";
import { createOriginPolicy } from "../lib/originPolicy.js";

function checkOrigin(policy, origin) {
    return new Promise((resolve) => {
        policy(origin, (error, allowed) => resolve({ error, allowed }));
    });
}

test("production CORS allows the configured app but denies loopback origins even when listed", async () => {
    const policy = createOriginPolicy([
        "https://mixer.example",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ], false);

    assert.deepEqual(await checkOrigin(policy, "https://mixer.example"), {
        error: null,
        allowed: true,
    });
    assert.equal((await checkOrigin(policy, "http://localhost:5173")).allowed, undefined);
    assert.equal((await checkOrigin(policy, "http://127.0.0.1:5173")).allowed, undefined);
    assert.equal((await checkOrigin(policy, "https://untrusted.example")).allowed, undefined);
});

test("development CORS allows loopback origins and requests without an Origin header", async () => {
    const policy = createOriginPolicy(["https://mixer.example"], true);

    assert.equal((await checkOrigin(policy, "http://localhost:5173")).allowed, true);
    assert.equal((await checkOrigin(policy, "http://127.0.0.1:4000")).allowed, true);
    assert.equal((await checkOrigin(policy, undefined)).allowed, true);
});
