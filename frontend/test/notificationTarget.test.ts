import test from "node:test";
import assert from "node:assert/strict";

import { notificationTarget } from "../src/lib/notificationTarget.ts";

test("post-targeted notifications resolve to the post detail route", () => {
  assert.equal(
    notificationTarget({ type: "like", entityType: "post", entityId: "42", actor: { username: "bob" } }),
    "/post/42",
  );
  assert.equal(
    notificationTarget({ type: "comment", entityType: "post", entityId: "7", actor: null }),
    "/post/7",
  );
  // Numeric-style ids arrive as strings from the API.
  assert.equal(
    notificationTarget({ type: "reply", entityType: "post", entityId: 99 }),
    "/post/99",
  );
});

test("post notifications reject unsafe or missing ids", () => {
  assert.equal(notificationTarget({ type: "like", entityType: "post", entityId: null }), null);
  assert.equal(notificationTarget({ type: "like", entityType: "post", entityId: "0" }), null);
  assert.equal(notificationTarget({ type: "like", entityType: "post", entityId: "../admin" }), null);
  assert.equal(notificationTarget({ type: "like", entityType: "post", entityId: "1/2" }), null);
});

test("user-targeted notifications resolve to the actor profile", () => {
  assert.equal(
    notificationTarget({ type: "follow", entityType: "user", entityId: "3", actor: { username: "alice" } }),
    "/profile/alice",
  );
  assert.equal(
    notificationTarget({ type: "follow_accepted", entityType: "user", entityId: "3", actor: { username: "  carol " } }),
    "/profile/carol",
  );
  assert.equal(
    notificationTarget({ type: "follow_request", entityType: "user", entityId: "3", actor: { username: "dave" } }),
    "/profile/dave",
  );
  assert.equal(notificationTarget({ type: "follow", actor: { username: "eve" } }), "/profile/eve");
});

test("user-targeted notifications without a username do not link", () => {
  assert.equal(notificationTarget({ type: "follow", entityType: "user", entityId: "3", actor: null }), null);
  assert.equal(notificationTarget({ type: "follow", entityType: "user", entityId: "3", actor: { username: "   " } }), null);
});

test("unknown notification kinds return null instead of a dead link", () => {
  assert.equal(notificationTarget({ type: "system", entityType: null, entityId: null }), null);
  assert.equal(notificationTarget({ type: "mention", entityType: "comment", entityId: "5" }), null);
  assert.equal(notificationTarget({}), null);
});

test("usernames are URL-encoded", () => {
  assert.equal(
    notificationTarget({ type: "follow", entityType: "user", actor: { username: "a b/c" } }),
    "/profile/a%20b%2Fc",
  );
});
