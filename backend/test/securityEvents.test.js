import test from "node:test";
import assert from "node:assert/strict";
import { createSecurityEvent, hashSourceIp } from "../lib/securityEvents.js";

test("creates a bounded allowlisted security event", () => {
    const event = createSecurityEvent({
        severity: "high",
        category: "authentication",
        actorId: "30000000-0000-4000-8000-000000000001",
        requestId: "req-123",
        route: "/ai/chat",
        outcome: "invalid_supabase_access_token",
        sourceIp: "203.0.113.10",
        rule: "supabase_bearer_verification",
    });

    assert.equal(event.event, "mixer.security");
    assert.equal(event.category, "authentication");
    assert.equal(event.severity, "high");
    assert.equal(event.outcome, "invalid_supabase_access_token");
    assert.equal(event.sourceIpHash, hashSourceIp("203.0.113.10"));
    assert.equal(Object.hasOwn(event, "authorization"), false);
    assert.equal(Object.hasOwn(event, "token"), false);
    assert.equal(Object.hasOwn(event, "password"), false);
});
