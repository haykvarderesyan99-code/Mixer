import test from "node:test";
import assert from "node:assert/strict";

import {
  applyIncomingMessage,
  chatPreview,
  chatTimestamp,
  countUnreadForMember,
  EMPTY_CHAT_ACTIVITY,
  latestMessageOf,
  markActivityRead,
  sortChatsByActivity,
  totalUnreadOf,
  type ChatActivityMessage,
  type ChatActivityState,
} from "../src/lib/chatActivity.ts";

const viewer = "viewer-1";
const peer = "peer-2";

function message(overrides: Partial<ChatActivityMessage>): ChatActivityMessage {
  return {
    id: "m-1",
    chat_id: "chat-1",
    sender_id: peer,
    content: "hello",
    created_at: "2026-12-30T10:00:00.000Z",
    ...overrides,
  };
}

test("countUnreadForMember ignores the viewer's own messages and honours the read marker", () => {
  const rows = [
    { sender_id: viewer, created_at: "2026-12-30T12:00:00.000Z" },
    { sender_id: peer, created_at: "2026-12-30T09:00:00.000Z" },
    { sender_id: peer, created_at: "2026-12-30T11:00:00.000Z" },
  ];
  assert.equal(countUnreadForMember(rows, viewer, "2026-12-30T10:00:00.000Z"), 1);
  assert.equal(countUnreadForMember(rows, viewer, null), 2);
  assert.equal(countUnreadForMember(rows, viewer, "2026-12-30T11:00:00.000Z"), 0);
  assert.equal(countUnreadForMember([], viewer, null), 0);
});

test("latestMessageOf orders by (created_at, id)", () => {
  const older = message({ id: "b", created_at: "2026-12-30T10:00:00.000Z" });
  const sameTimeHigherId = message({ id: "c", created_at: "2026-12-30T10:00:00.000Z" });
  const newest = message({ id: "a", created_at: "2026-12-30T10:00:01.000Z" });
  assert.equal(latestMessageOf([newest, older, sameTimeHigherId])?.id, "a");
  assert.equal(latestMessageOf([older, sameTimeHigherId])?.id, "c");
  assert.equal(latestMessageOf([]), null);
});

test("applyIncomingMessage increments unread for peer messages only and deduplicates redelivery", () => {
  const base: ChatActivityState = { ...EMPTY_CHAT_ACTIVITY, lastReadAt: "2026-12-30T09:00:00.000Z" };
  const incoming = message({ id: "m-5", created_at: "2026-12-30T10:00:00.000Z" });
  const next = applyIncomingMessage(base, incoming, viewer);
  assert.equal(next.unreadCount, 1);
  assert.equal(next.lastMessage?.id, "m-5");

  // Same row delivered twice must not double count.
  const repeated = applyIncomingMessage(next, incoming, viewer);
  assert.equal(repeated, next);

  // Own message updates the preview but never increases unread.
  const own = message({ id: "m-6", sender_id: viewer, content: "hi back", created_at: "2026-12-30T10:05:00.000Z" });
  const afterOwn = applyIncomingMessage(next, own, viewer);
  assert.equal(afterOwn.unreadCount, 1);
  assert.equal(afterOwn.lastMessage?.id, "m-6");

  // A message older than the read marker is not unread.
  const stale = message({ id: "m-0", created_at: "2026-12-30T08:00:00.000Z" });
  assert.equal(applyIncomingMessage(base, stale, viewer).unreadCount, 0);
});

test("markActivityRead clears unread and never moves the marker backwards", () => {
  const state: ChatActivityState = {
    lastMessage: message({ id: "m-9", created_at: "2026-12-30T12:00:00.000Z" }),
    unreadCount: 4,
    lastReadAt: "2026-12-30T11:00:00.000Z",
  };
  const cleared = markActivityRead(state, "2026-12-30T12:00:00.000Z");
  assert.equal(cleared.unreadCount, 0);
  assert.equal(cleared.lastReadAt, "2026-12-30T12:00:00.000Z");

  const notBackwards = markActivityRead(state, "2026-12-30T10:00:00.000Z");
  assert.equal(notBackwards.lastReadAt, "2026-12-30T11:00:00.000Z");
});

test("sortChatsByActivity orders by latest message then chat creation, then totalUnreadOf sums", () => {
  const entries = [
    { chat: { id: "c1", created_at: "2026-12-28T10:00:00.000Z" }, activity: { lastMessage: message({ created_at: "2026-12-30T09:00:00.000Z" }), unreadCount: 2 } },
    { chat: { id: "c2", created_at: "2026-12-29T10:00:00.000Z" }, activity: { lastMessage: null, unreadCount: 0 } },
    { chat: { id: "c3", created_at: "2026-12-27T10:00:00.000Z" }, activity: { lastMessage: message({ created_at: "2026-12-30T11:00:00.000Z" }), unreadCount: 1 } },
  ];
  assert.deepEqual(sortChatsByActivity(entries).map((entry) => entry.chat.id), ["c3", "c1", "c2"]);
  assert.equal(totalUnreadOf(entries), 3);
  assert.equal(totalUnreadOf([]), 0);
});

test("chatPreview prefixes own messages, collapses whitespace and truncates", () => {
  assert.equal(chatPreview(null, viewer), null);
  assert.equal(chatPreview({ sender_id: peer, content: "   " }, viewer), null);
  assert.equal(chatPreview({ sender_id: peer, content: "hello\n  world" }, viewer), "hello world");
  assert.equal(chatPreview({ sender_id: viewer, content: "mine" }, viewer), "You: mine");
  const long = chatPreview({ sender_id: peer, content: "x".repeat(120) }, viewer, 20);
  assert.equal(long?.length, 20);
  assert.equal(long?.endsWith("…"), true);
});

test("chatTimestamp renders a same-day time, Yesterday, and an older date", () => {
  const now = new Date(2026, 11, 31, 15, 0, 0);
  const sameDay = chatTimestamp(new Date(2026, 11, 31, 9, 30, 0).toISOString(), now);
  assert.match(sameDay, /\d/);
  assert.equal(chatTimestamp(new Date(2026, 11, 30, 22, 0, 0).toISOString(), now), "Yesterday");
  const older = chatTimestamp(new Date(2026, 10, 5, 12, 0, 0).toISOString(), now);
  assert.match(older, /Nov/);
  assert.equal(chatTimestamp("not-a-date", now), "");
});
