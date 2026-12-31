import { useState, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { supabase, supabaseConfigured } from "../lib/supabase";
import type { Chat, ChatMember, Profile } from "../types/database";
import {
  applyIncomingMessage,
  EMPTY_CHAT_ACTIVITY,
  markActivityRead,
  sortChatsByActivity,
  totalUnreadOf,
  type ChatActivityMessage,
  type ChatActivityState,
} from "../lib/chatActivity";

export type EnrichedChat = {
  chat: Chat;
  member: ChatMember;
  profiles: Profile[];
  activity: ChatActivityState;
};

/**
 * Supabase returns plain PostgrestError objects (not Error instances), so the
 * old `err instanceof Error` fallback hid the real cause. Surface the database
 * message and explain schema drift instead of a generic load failure.
 */
function describeChatLoadError(err: unknown): string {
  const record = (typeof err === "object" && err !== null ? err : {}) as { message?: unknown; code?: unknown };
  const message = typeof record.message === "string" ? record.message : "";
  const code = typeof record.code === "string" ? record.code : "";
  if (code === "42703" || code === "PGRST202" || /does not exist|Could not find the function/i.test(message)) {
    return "Chat integration pending — required Supabase migrations (0002, 0003, 0005, 0006) are not applied to this project. Messaging will be available once migrations are applied.";
  }
  return message ? `Failed to load conversations: ${message}` : "Failed to load conversations";
}

// ---- Shared unread total (sidebar badge + workspace stay in sync) ----
type UnreadListener = (total: number) => void;
let sharedUnreadTotal = 0;
const unreadListeners = new Set<UnreadListener>();

function publishUnreadTotal(total: number) {
  if (total === sharedUnreadTotal) return;
  sharedUnreadTotal = total;
  for (const listener of unreadListeners) listener(total);
}

function subscribeUnreadTotal(listener: UnreadListener) {
  unreadListeners.add(listener);
  return () => {
    unreadListeners.delete(listener);
  };
}

/** Total unread direct/group messages across the signed-in user's conversations. */
export function useUnreadMessagesTotal(): number {
  return useSyncExternalStore(
    subscribeUnreadTotal,
    () => sharedUnreadTotal,
    () => sharedUnreadTotal,
  );
}

const activityMessageColumns = "id, chat_id, sender_id, content, created_at";

// `chats.name` is only created by the unapproved group-chat migrations
// (0008/0010). Selecting it on the approved schema
// (0001→0002→0006→0003→0005) fails with 42703 and would break direct-message
// loading, so fall back to the approved direct-chat columns and treat name as
// null when the column is absent.
const CHAT_COLUMNS = "id, created_by, created_at, direct_participant_low, direct_participant_high";
const CHAT_COLUMNS_WITH_NAME = `${CHAT_COLUMNS}, name`;

async function loadChatRows(chatIds: string[]): Promise<{ data: Chat[]; error: unknown }> {
  const withName = await supabase.from("chats").select(CHAT_COLUMNS_WITH_NAME).in("id", chatIds);
  if (!withName.error) return { data: (withName.data ?? []) as unknown as Chat[], error: null };
  const code = (withName.error as { code?: unknown }).code;
  if (code !== "42703") return { data: [], error: withName.error };
  const withoutName = await supabase.from("chats").select(CHAT_COLUMNS).in("id", chatIds);
  if (withoutName.error) return { data: [], error: withoutName.error };
  const rows = (withoutName.data ?? []) as unknown as Omit<Chat, "name">[];
  return { data: rows.map((row) => ({ ...row, name: null })), error: null };
}

// supabase-js returns the existing channel for a repeated topic name, so each
// hook instance needs its own topic or one instance's cleanup would tear down
// the other's subscription.
let channelSequence = 0;

async function loadChatActivity(chatId: string, viewerId: string, lastReadAt: string | null): Promise<ChatActivityState> {
  let unreadQuery = supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("chat_id", chatId)
    .neq("sender_id", viewerId)
    .is("deleted_at", null);
  if (lastReadAt) unreadQuery = unreadQuery.gt("created_at", lastReadAt);

  const [latestResult, unreadResult] = await Promise.all([
    supabase
      .from("messages")
      .select(activityMessageColumns)
      .eq("chat_id", chatId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1),
    unreadQuery,
  ]);

  if (latestResult.error) throw latestResult.error;
  if (unreadResult.error) throw unreadResult.error;

  const rows = (latestResult.data ?? []) as ChatActivityMessage[];
  return {
    lastMessage: rows[0] ?? null,
    unreadCount: unreadResult.count ?? 0,
    lastReadAt,
  };
}

export function useChats(userId: string | undefined) {
  const [chats, setChats] = useState<EnrichedChat[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestVersion = useRef(0);

  const fetchChats = useCallback(async () => {
    const version = ++requestVersion.current;
    if (!userId || !supabaseConfigured) {
      setChats([]);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const { data: memberRows, error: memberError } = await supabase
        .from("chat_members")
        .select("chat_id, user_id, joined_at, last_read_at")
        .eq("user_id", userId);

      if (memberError) throw memberError;
      if (!memberRows?.length) {
        if (version === requestVersion.current) setChats([]);
        return;
      }

      const chatIds = memberRows.map((member) => member.chat_id);
      const [chatsResult, membersResult] = await Promise.all([
        loadChatRows(chatIds),
        supabase
          .from("chat_members")
          .select("chat_id, user_id, joined_at, last_read_at")
          .in("chat_id", chatIds),
      ]);

      if (chatsResult.error) throw chatsResult.error;
      if (membersResult.error) throw membersResult.error;

      const allMembers = membersResult.data as ChatMember[];
      const otherUserIds = [...new Set(
        allMembers
          .filter((member) => member.user_id !== userId)
          .map((member) => member.user_id),
      )];
      const profilesResult = otherUserIds.length
        ? await supabase
          .from("profiles")
          .select("id, username, display_name, avatar_url, bio, created_at, is_private")
          .in("id", otherUserIds)
        : { data: [], error: null };

      if (profilesResult.error) throw profilesResult.error;

      const profileById = new Map(
        (profilesResult.data as Profile[]).map((profile) => [profile.id, profile]),
      );
      const chatById = new Map(
        (chatsResult.data as Chat[]).map((chat) => [chat.id, chat]),
      );

      // Unread state and the latest message are derived from rows the viewer's
      // RLS already exposes (see lib/chatActivity.ts).
      const activityByChatId = new Map<string, ChatActivityState>();
      const activityResults = await Promise.all(
        (memberRows as ChatMember[]).map(async (member) => {
          if (!chatById.has(member.chat_id)) return null;
          const activity = await loadChatActivity(member.chat_id, userId, member.last_read_at ?? null);
          return { chatId: member.chat_id, activity };
        }),
      );
      for (const result of activityResults) {
        if (result) activityByChatId.set(result.chatId, result.activity);
      }

      const enriched = sortChatsByActivity(
        (memberRows as ChatMember[])
          .map((member) => {
            const chat = chatById.get(member.chat_id);
            if (!chat) return null;
            // For group chats include ALL other members; for 1:1 chats this is
            // exactly one profile. Each member row maps to their own chat entry.
            const chatMembers = allMembers.filter((candidate) => candidate.chat_id === member.chat_id);
            const chatProfiles = chatMembers
              .filter((candidate) => candidate.user_id !== userId)
              .map((candidate) => profileById.get(candidate.user_id))
              .filter((profile): profile is Profile => Boolean(profile));
            return {
              chat,
              member: member as ChatMember,
              profiles: chatProfiles,
              activity: activityByChatId.get(member.chat_id) ?? { ...EMPTY_CHAT_ACTIVITY, lastReadAt: member.last_read_at ?? null },
            };
          })
          .filter((entry): entry is EnrichedChat => entry !== null),
      );

      if (version === requestVersion.current) {
        setChats(enriched);
      }
    } catch (err) {
      if (version === requestVersion.current) {
        setError(describeChatLoadError(err));
        setChats([]);
      }
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void Promise.resolve().then(fetchChats);
    return () => {
      requestVersion.current += 1;
    };
  }, [fetchChats]);

  // Subscribe to new messages across the viewer's conversations so the list
  // order and unread badges update without a manual refresh. RLS limits the
  // delivered rows to chats the viewer belongs to.
  useEffect(() => {
    if (!userId || !supabaseConfigured) return;
    let recovering = false;
    const channel = supabase
      .channel(`chats-activity:${userId}:${++channelSequence}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          const incoming = payload.new as ChatActivityMessage;
          if (!incoming?.chat_id || !incoming?.id) return;
          setChats((previous) => {
            if (!previous.some((entry) => entry.chat.id === incoming.chat_id)) return previous;
            const updated = previous.map((entry) =>
              entry.chat.id === incoming.chat_id
                ? { ...entry, activity: applyIncomingMessage(entry.activity, incoming, userId) }
                : entry,
            );
            return sortChatsByActivity(updated);
          });
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          recovering = true;
        } else if (status === "SUBSCRIBED" && recovering) {
          recovering = false;
          void fetchChats();
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, fetchChats]);

  const markChatRead = useCallback((chatId: string, readAt: string) => {
    setChats((previous) => {
      let changed = false;
      const updated = previous.map((entry) => {
        if (entry.chat.id !== chatId) return entry;
        const nextActivity = markActivityRead(entry.activity, readAt);
        if (nextActivity === entry.activity) return entry;
        changed = true;
        return { ...entry, activity: nextActivity };
      });
      return changed ? updated : previous;
    });
  }, []);

  const computedUnread = useMemo(() => totalUnreadOf(chats), [chats]);

  useEffect(() => {
    publishUnreadTotal(userId ? computedUnread : 0);
  }, [computedUnread, userId]);

  // Read the shared total so every mounted consumer (sidebar badge, workspace)
  // sees the latest value after any instance marks a conversation read.
  const totalUnread = useUnreadMessagesTotal();

  return { chats, loading, error, refetch: fetchChats, markChatRead, totalUnread };
}
