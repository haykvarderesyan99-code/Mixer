import { useState, useCallback, useEffect } from "react";
import { supabase, supabaseConfigured } from "../lib/supabase";
import type { Chat, ChatMember, Profile, Message } from "../types/database";

export type EnrichedChat = {
  chat: Chat;
  member: ChatMember;
  profile: Profile | null;
  latest: Message | null;
  unreadCount: number;
};

export function useChats(userId: string | undefined) {
  const [chats, setChats] = useState<EnrichedChat[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchChats = useCallback(async () => {
    if (!userId || !supabaseConfigured) return;
    setLoading(true);
    setError(null);

    try {
      // 1. Get all chat memberships for this user
      const { data: memberRows, error: mErr } = await supabase
        .from("chat_members")
        .select("chat_id, user_id, joined_at, last_read_at")
        .eq("user_id", userId);

      if (mErr) throw mErr;
      if (!memberRows?.length) {
        setChats([]);
        return;
      }

      const chatIds = memberRows.map((m) => m.chat_id as string);

      // 2. Parallel fetches
      const [chatsRes, allMembersRes, messagesRes] = await Promise.all([
        supabase.from("chats").select("id, created_by, created_at").in("id", chatIds),
        supabase.from("chat_members").select("chat_id, user_id, joined_at").in("chat_id", chatIds),
        supabase
          .from("messages")
          .select(
            "id, chat_id, sender_id, content, created_at, updated_at, deleted_at, reply_to_id, attachment_url, attachment_type"
          )
          .in("chat_id", chatIds)
          .is("deleted_at", null)
          .order("created_at", { ascending: false }),
      ]);

      if (chatsRes.error) throw chatsRes.error;
      if (allMembersRes.error) throw allMembersRes.error;
      if (messagesRes.error) throw messagesRes.error;

      const allChats = chatsRes.data as Chat[];
      const allMembers = allMembersRes.data as ChatMember[];
      const allMessages = allMembersRes.data ? (messagesRes.data as Message[]) : [];

      // 3. Get profiles of all members (excluding current user)
      const otherUserIds = [...new Set(
        allMembers
          .filter((m) => m.user_id !== userId)
          .map((m) => m.user_id as string)
      )];

      const profilesRes = otherUserIds.length
        ? await supabase
            .from("profiles")
            .select("id, username, display_name, avatar_url, bio, created_at")
            .in("id", otherUserIds)
        : { data: [], error: null };

      if (profilesRes.error) throw profilesRes.error;

      const profileMap = new Map((profilesRes.data as Profile[]).map((p) => [p.id, p]));
      const latestByChat = new Map<string, Message>();
      allMessages.forEach((msg) => {
        if (!latestByChat.has(msg.chat_id)) latestByChat.set(msg.chat_id, msg);
      });

      const enriched: EnrichedChat[] = memberRows
        .map((myMembership) => {
          const chat = allChats.find((c) => c.id === myMembership.chat_id);
          if (!chat) return null;

          const otherMember = allMembers.find(
            (m) => m.chat_id === myMembership.chat_id && m.user_id !== userId
          );
          const profile = otherMember ? (profileMap.get(otherMember.user_id as string) ?? null) : null;
          const latest = latestByChat.get(chat.id) ?? null;

          // Count unread: messages after last_read_at
          const lastReadAt = (myMembership as { chat_id: string; user_id: string; joined_at: string; last_read_at?: string | null }).last_read_at;
          const unreadCount = lastReadAt
            ? allMessages.filter(
                (m) =>
                  m.chat_id === chat.id &&
                  m.sender_id !== userId &&
                  m.created_at > lastReadAt
              ).length
            : 0;

          return { chat, member: myMembership as ChatMember, profile, latest, unreadCount };
        })
        .filter((c): c is EnrichedChat => Boolean(c))
        .sort((a, b) => {
          const aTime = a.latest?.created_at ?? a.chat.created_at;
          const bTime = b.latest?.created_at ?? b.chat.created_at;
          return bTime.localeCompare(aTime);
        });

      setChats(enriched);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load chats");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    let mounted = true;
    void Promise.resolve().then(() => {
      if (mounted) void fetchChats();
    });
    return () => {
      mounted = false;
    };
  }, [fetchChats]);

  return { chats, loading, error, refetch: fetchChats };
}

