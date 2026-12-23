import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import jwt from "jsonwebtoken";
import {
    createLiveKitRoomToken,
    createTurnCredentials,
} from "../src/calls/calls.router.js";

const conversationId = "10000000-0000-4000-8000-000000000010";

test("TURN credentials are short-lived and never expose the shared secret", () => {
    const secret = "turn-test-secret-never-return";
    const issued = createTurnCredentials({
        userId: "user-a",
        turnUrls: "turn:example.invalid:3478",
        turnSecret: secret,
        ttlSeconds: "120",
        nowSec: 1_700_000_000,
    });

    assert.equal(issued.ttlSeconds, 120);
    assert.ok(!JSON.stringify(issued).includes(secret));
    const [iceServer] = issued.iceServers;
    assert.equal(
        iceServer.credential,
        createHmac("sha1", secret).update(iceServer.username).digest("base64"),
    );
});

test("LiveKit token is room-scoped and does not expose the API secret", () => {
    const apiSecret = "livekit-test-secret-never-return";
    const issued = createLiveKitRoomToken({
        userId: "user-a",
        room: `chat:${conversationId}`,
        apiKey: "test-key",
        apiSecret,
        ttlSeconds: "120",
    });

    assert.ok(!JSON.stringify(issued).includes(apiSecret));
    const decoded = jwt.verify(issued.token, apiSecret, { algorithms: ["HS256"] });
    assert.equal(decoded.sub, "user-a");
    assert.equal(decoded.video.room, `chat:${conversationId}`);
    assert.equal(decoded.video.roomJoin, true);
});
