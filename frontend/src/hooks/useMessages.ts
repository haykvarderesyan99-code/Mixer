import { useEffect, useRef, useState, useCallback } from "react";
import { supabase, supabaseConfigured } from "../lib/supabase";
import type { Message } from "../types/database";

type MessageCursor = Pick<Message, "created_at" | "id">;
type UseMessagesOptions = {
  chatId: string | null;
  userId: string | undefined;
  initialLimit?: number;
};

const messageColumns =
  "id, chat_id, sender_id, content, created_at, updated_at, deleted_at, reply_to_id, attachment_url, attachment_type";

function compareMessages(left: Message, right: Message) {
  const timeOrder = left.created_at.localeCompare(right.created_at);
  return timeOrder || left.id.localeCompare(right.id);
}

function mergeMessages(previous: Message[], incoming: Message[]) {
  const byId = new Map(previous.map((message) => [message.id, message]));
  incoming.forEach((message) => byId.set(message.id, message));
  return [...byId.values()].sort(compareMessages);
}

export function useMessages({ chatId, userId, initialLimit = 50 }: UseMessagesOptions) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const currentChatId = useRef(chatId);
  const requestVersion = useRef(0);
  const fetchMoreVersion = useRef(0);

  const fetchMessages = useCallback(
    async (before?: MessageCursor, options: { replace?: boolean } = {}) => {
      if (!chatId || !supabaseConfigured) return;
      const version = before ? ++fetchMoreVersion.current : ++requestVersion.current;
      const requestedChatId = chatId;
      if (before) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        let query = supabase
          .from("messages")
          .select(messageColumns)
          .eq("chat_id", requestedChatId)
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(initialLimit);

        if (before) {
          query = query.or(
            `created_at.lt.${before.created_at},and(created_at.eq.${before.created_at},id.lt.${before.id})`,
          );
        }

        const { data, error: queryError } = await query;
        if (queryError) throw queryError;
        const currentVersion = before ? fetchMoreVersion : requestVersion;
        if (version !== currentVersion.current || currentChatId.current !== requestedChatId) return;

        const fetched = [...(data as Message[])].reverse();
        setMessages((previous) => options.replace && !before ? fetched : mergeMessages(previous, fetched));
        if (!before) setHasMore(fetched.length === initialLimit);
        if (before && fetched.length < initialLimit) setHasMore(false);
      } catch (err) {
        if (version === (before ? fetchMoreVersion : requestVersion).current && currentChatId.current === requestedChatId) {
          setError(err instanceof Error ? err.message : "Failed to load messages");
        }
      } finally {
        if (version === (before ? fetchMoreVersion : requestVersion).current && currentChatId.current === requestedChatId) {
          if (before) setLoadingMore(false);
          else setLoading(false);
        }
      }
    },
    [chatId, initialLimit],
  );

  const appendMessage = useCallback((message: Message) => {
    if (message.chat_id !== currentChatId.current) return;
    setMessages((previous) => mergeMessages(previous, [message]));
  }, []);

  const loadMore = useCallback(() => {
    if (!messages.length || !hasMore || loading || loadingMore) return;
    const oldest = messages[0];
    void fetchMessages({ created_at: oldest.created_at, id: oldest.id });
  }, [fetchMessages, hasMore, loading, loadingMore, messages]);

  const sendMessage = useCallback(
    async (rawContent: string) => {
      const content = rawContent.trim();
      if (!chatId || !userId || !supabaseConfigured) {
        throw new Error("Sign in to send a message.");
      }
      if (!content) return null;
      if (content.length > 4096) {
        throw new Error("Messages must be 4096 characters or fewer.");
      }
      if (sending) {
        throw new Error("A message is already being sent.");
      }

      setSending(true);
      setError(null);
      try {
        const { data, error: insertError } = await supabase
          .from("messages")
          .insert({ chat_id: chatId, sender_id: userId, content })
          .select(messageColumns)
          .single();
        if (insertError) throw insertError;

        const message = data as Message;
        appendMessage(message);
        return message;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Message could not be sent";
        setError(message);
        throw err;
      } finally {
        setSending(false);
      }
    },
    [appendMessage, chatId, sending, userId],
  );

  useEffect(() => {
    currentChatId.current = chatId;
    requestVersion.current += 1;
    fetchMoreVersion.current += 1;
    const version = requestVersion.current;
    void Promise.resolve().then(() => {
      if (version !== requestVersion.current) return;
      setMessages([]);
      setHasMore(false);
      setLoadingMore(false);
      setError(null);
      if (!chatId || !supabaseConfigured) {
        setLoading(false);
        return;
      }
      void fetchMessages(undefined, { replace: true });
    });

    if (!chatId || !supabaseConfigured) {
      return () => {
        requestVersion.current += 1;
      };
    }

    let recovering = false;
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
        (payload) => appendMessage(payload.new as Message),
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "messages",
          filter: `chat_id=eq.${chatId}`,
        },
        (payload) => appendMessage(payload.new as Message),
      )
      .subscribe((status) => {
        // Recover from a dropped websocket or server-side event replay by
        // reconciling the persisted history when Realtime reconnects.
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          recovering = true;
        } else if (status === "SUBSCRIBED" && recovering) {
          recovering = false;
          void fetchMessages(undefined, { replace: true });
        }
      });

    return () => {
      requestVersion.current += 1;
      fetchMoreVersion.current += 1;
      void supabase.removeChannel(channel);
    };
  }, [appendMessage, chatId, fetchMessages, userId]);

  return { messages, loading, loadingMore, sending, error, hasMore, loadMore, sendMessage, refetch: fetchMessages };
}
