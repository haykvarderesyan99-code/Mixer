/**
 * Pure chat-activity helpers shared by the messaging hooks and components.
 *
 * Messaging metadata lives in Supabase (chats, chat_members, messages). The
 * release candidate `0012_messaging_unread_view.sql` that would compute unread
 * counts in SQL is NOT approved for apply, so unread state is derived here
 * from RLS-protected rows the viewer is already allowed to read:
 *   - the viewer's own `chat_members.last_read_at` marker, and
 *   - messages in a chat the viewer is a member of.
 *
 * Rules:
 *   - A message is unread when it was not sent by the viewer and it arrived
 *     after the viewer's `last_read_at` marker (a null marker = everything).
 *   - Soft-deleted messages are excluded by the queries, not counted here.
 *   - Realtime deliveries are de-duplicated by message id.
 */

export type ChatActivityMessage = {
  id: string;
  chat_id: string;
  sender_id: string;
  content: string;
  created_at: string;
};

export type ChatActivityState = {
  /** Most recent (non-deleted) message in the conversation, if any. */
  lastMessage: ChatActivityMessage | null;
  /** Messages from other people newer than the viewer's read marker. */
  unreadCount: number;
  /** The viewer's persisted read marker for this conversation. */
  lastReadAt: string | null;
};

export const EMPTY_CHAT_ACTIVITY: ChatActivityState = {
  lastMessage: null,
  unreadCount: 0,
  lastReadAt: null,
};

/** Count messages from other people that arrived after the read marker. */
export function countUnreadForMember(
  messages: ReadonlyArray<Pick<ChatActivityMessage, "sender_id" | "created_at">>,
  viewerId: string,
  lastReadAt: string | null | undefined,
): number {
  let count = 0;
  for (const message of messages) {
    if (message.sender_id === viewerId) continue;
    if (lastReadAt == null || message.created_at > lastReadAt) count += 1;
  }
  return count;
}

/** Most recent message according to the (created_at, id) ordering used everywhere. */
export function latestMessageOf(
  messages: ReadonlyArray<ChatActivityMessage>,
): ChatActivityMessage | null {
  let latest: ChatActivityMessage | null = null;
  for (const message of messages) {
    if (latest === null || compareMessages(message, latest) > 0) latest = message;
  }
  return latest;
}

/** Apply a newly delivered message to a conversation's activity state. */
export function applyIncomingMessage(
  activity: ChatActivityState,
  message: ChatActivityMessage,
  viewerId: string,
): ChatActivityState {
  // Realtime can redeliver the same row; never count a message twice.
  if (activity.lastMessage?.id === message.id) return activity;

  const isOwn = message.sender_id === viewerId;
  const isUnread =
    !isOwn && (activity.lastReadAt == null || message.created_at > activity.lastReadAt);
  const replacesLatest =
    activity.lastMessage === null || compareMessages(message, activity.lastMessage) > 0;

  return {
    lastMessage: replacesLatest ? message : activity.lastMessage,
    unreadCount: isUnread ? activity.unreadCount + 1 : activity.unreadCount,
    lastReadAt: activity.lastReadAt,
  };
}

/** Mark a conversation read up to `readAt` (used after the marker is persisted). */
export function markActivityRead(
  activity: ChatActivityState,
  readAt: string,
): ChatActivityState {
  const lastReadAt = activity.lastReadAt && activity.lastReadAt > readAt
    ? activity.lastReadAt
    : readAt;
  return { ...activity, unreadCount: 0, lastReadAt };
}

/** Sort conversation entries by most recent activity first (stable on chat id). */
export function sortChatsByActivity<
  T extends {
    chat: { id: string; created_at: string };
    activity?: Pick<ChatActivityState, "lastMessage">;
  },
>(entries: ReadonlyArray<T>): T[] {
  return [...entries].sort((left, right) => {
    const byActivity = activityTimestamp(right).localeCompare(activityTimestamp(left));
    if (byActivity !== 0) return byActivity;
    return right.chat.id.localeCompare(left.chat.id);
  });
}

function activityTimestamp(entry: {
  chat: { created_at: string };
  activity?: Pick<ChatActivityState, "lastMessage">;
}): string {
  return entry.activity?.lastMessage?.created_at ?? entry.chat.created_at;
}

/** Sum unread counts across conversations. */
export function totalUnreadOf(
  entries: ReadonlyArray<{ activity?: Pick<ChatActivityState, "unreadCount"> }>,
): number {
  return entries.reduce((sum, entry) => sum + (entry.activity?.unreadCount ?? 0), 0);
}

/** One-line preview of a message for the conversation list. */
export function chatPreview(
  message: Pick<ChatActivityMessage, "sender_id" | "content"> | null,
  viewerId: string,
  maxLength = 80,
): string | null {
  if (!message) return null;
  const collapsed = message.content.replace(/\s+/g, " ").trim();
  if (!collapsed) return null;
  const prefix = message.sender_id === viewerId ? "You: " : "";
  const text = `${prefix}${collapsed}`;
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

/** Short timestamp for the conversation list. */
export function chatTimestamp(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return "Yesterday";
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString([], { month: "short", day: "numeric" });
  }
  return date.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });
}

function compareMessages(left: { created_at: string; id: string }, right: { created_at: string; id: string }): number {
  const byTime = left.created_at.localeCompare(right.created_at);
  if (byTime !== 0) return byTime;
  return left.id.localeCompare(right.id);
}
