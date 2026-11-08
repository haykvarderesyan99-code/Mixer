import { useEffect, useRef, useState, useCallback } from "react";
import { supabase, supabaseConfigured } from "../lib/supabase";
import type { Message } from "../types/database";

type UseMessagesOptions = {
  chatId: string | null;
  initialLimit?: number;
};

export function useMessages({ chatId, initialLimit = 50 }: UseMessagesOptions) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  const fetchMessages = useCallback(
    async (before?: string) => {
      if (!chatId || !supabaseConfigured) return;
      setLoading(true);
      setError(null);
      try {
        let query = supabase
          .from("messages")
          .select(
            "id, chat_id, sender_id, content, created_at, updated_at, deleted_at, reply_to_id, attachment_url, attachment_type"
          )
          .eq("chat_id", chatId)
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .limit(initialLimit);

        if (before) query = query.lt("created_at", before);

        const { data, error: qErr } = await query;
        if (qErr) throw qErr;

        const fetched = (data as Message[]).reverse();
        if (before) {
          setMessages((prev) => [...fetched, ...prev]);
        } else {
          setMessages(fetched);
        }
        setHasMore(fetched.length === initialLimit);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load messages");
      } finally {
        setLoading(false);
      }
    },
    [chatId, initialLimit]
  );

  // Append a message sent via Socket.IO (backend) to the local list
  const appendMessage = useCallback((msg: Message) => {
    setMessages((prev) => {
      // Deduplicate by id
      if (prev.some((m) => m.id === msg.id)) return prev;
      return [...prev, msg];
    });
  }, []);

  // Load older messages (pagination)
  const loadMore = useCallback(() => {
    if (!messages.length || !hasMore || loading) return;
    void fetchMessages(messages[0].created_at);
  }, [fetchMessages, hasMore, loading, messages]);

  // Real-time subscription via Supabase channel
  useEffect(() => {
    if (!chatId || !supabaseConfigured) return;

    // Initial fetch
    let mounted = true;
    void Promise.resolve().then(() => {
      if (mounted) void fetchMessages();
    });

    // Subscribe to new messages via Supabase Realtime
    const channel = supabase
      .channel(`messages:${chatId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `chat_id=eq.${chatId}`,
        },
        (payload) => {
          const msg = payload.new as Message;
          appendMessage(msg);
        }
      )
      .subscribe();

    channelRef.current = channel;

    return () => {
      mounted = false;
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [chatId, fetchMessages, appendMessage]);

  return { messages, loading, error, hasMore, loadMore, appendMessage, refetch: fetchMessages };
}

