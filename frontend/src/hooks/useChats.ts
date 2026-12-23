import { useState, useCallback, useEffect, useRef } from "react";
import { supabase, supabaseConfigured } from "../lib/supabase";
import type { Chat, ChatMember, Profile } from "../types/database";

export type EnrichedChat = {
  chat: Chat;
  member: ChatMember;
  profile: Profile | null;
};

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
        supabase
          .from("chats")
          .select("id, created_by, created_at, direct_participant_low, direct_participant_high")
          .in("id", chatIds),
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

      const enriched = memberRows
        .map((member) => {
          const chat = chatById.get(member.chat_id);
          if (!chat) return null;
          const otherMember = allMembers.find(
            (candidate) => candidate.chat_id === member.chat_id && candidate.user_id !== userId,
          );
          return {
            chat,
            member: member as ChatMember,
            profile: otherMember ? profileById.get(otherMember.user_id) ?? null : null,
          };
        })
        .filter((chat): chat is EnrichedChat => chat !== null)
        .sort((left, right) => right.chat.created_at.localeCompare(left.chat.created_at));

      if (version === requestVersion.current) setChats(enriched);
    } catch (err) {
      if (version === requestVersion.current) {
        setError(err instanceof Error ? err.message : "Failed to load conversations");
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

  return { chats, loading, error, refetch: fetchChats };
}
