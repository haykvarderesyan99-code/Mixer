import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSocket } from "../hooks/useSocket";
import UserSearch from "./UserSearch";
import { useChats } from "../hooks/useChats";
import { useMessages } from "../hooks/useMessages";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth-context";
import type { Profile } from "../types/database";

type Props = { userId: string };

function profileName(profile: Profile | null) {
  return profile?.display_name || profile?.username || "Private profile";
}

export default function PersistentChatWorkspace({ userId }: Props) {
  const { chats, loading: chatsLoading, error: chatsError, refetch } = useChats(userId);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [composer, setComposer] = useState("");
  const [creatingChat, setCreatingChat] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const selectedChat = chats.find(({ chat }) => chat.id === selectedChatId) ?? chats[0] ?? null;
  const {
    messages,
    loading: messagesLoading,
    sending,
    error: messagesError,
    hasMore,
    loadMore,
    sendMessage,
  } = useMessages({ chatId: selectedChat?.chat.id ?? null, userId });

  // ---- Realtime: typing / presence / read receipts (server-authorized) ----
  const { session } = useAuth();
  const [typingPeers, setTypingPeers] = useState<Record<string, boolean>>({});
  const [presencePeers, setPresencePeers] = useState<Record<string, boolean>>({});
  const [readReceipts, setReadReceipts] = useState<Record<string, string>>({});
  const activeChatIdRef = useRef<string | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingSentRef = useRef(false);

  const socket = useSocket({
    token: session?.access_token ?? null,
    onTyping: (payload) => {
      if (payload.chatId !== activeChatIdRef.current || !payload.userId || payload.userId === userId) return;
      const uid = payload.userId;
      setTypingPeers((prev) => ({ ...prev, [uid]: payload.isTyping }));
    },
    onPresence: (payload) => {
      if (payload.chatId !== activeChatIdRef.current || !payload.userId || payload.userId === userId) return;
      const uid = payload.userId;
      setPresencePeers((prev) => ({ ...prev, [uid]: payload.online }));
    },
    onRead: (payload) => {
      if (payload.chatId !== activeChatIdRef.current || !payload.userId || payload.userId === userId) return;
      const uid = payload.userId;
      setReadReceipts((prev) => ({ ...prev, [uid]: payload.readAt }));
    },
  });

  const activeChatId = selectedChat?.chat.id ?? null;
  useEffect(() => {
    activeChatIdRef.current = activeChatId;
    if (!activeChatId) return;
    socket.joinChat(activeChatId);
    socket.subscribePresence(activeChatId);
    return () => { socket.leaveChat(activeChatId); };
  }, [activeChatId, socket]);

  useEffect(() => {
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    if (!activeChatId) return;
    const isTyping = composer.trim().length > 0;
    if (isTyping && !typingSentRef.current) {
      socket.sendTyping(activeChatId, true);
      typingSentRef.current = true;
    }
    typingTimeoutRef.current = setTimeout(() => {
      if (typingSentRef.current) {
        socket.sendTyping(activeChatId, false);
        typingSentRef.current = false;
      }
    }, 1500);
    return () => { if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current); };
  }, [composer, activeChatId, socket]);

  // When the peer's newest message arrives, emit a read receipt for it.
  useEffect(() => {
    if (!activeChatId || messages.length === 0) return;
    const latest = messages[messages.length - 1];
    if (latest.sender_id === userId) return;
    socket.sendRead(activeChatId, String(latest.id));
  }, [messages, activeChatId, userId, socket]);

  const startConversation = async (profile: Profile) => {
    setCreatingChat(true);
    setCreateError(null);
    try {
      const { data, error } = await supabase.rpc("create_direct_chat", {
        partner_user_id: profile.id,
      });
      if (error) throw error;
      if (!data) throw new Error("The conversation could not be created.");
      await refetch();
      setSelectedChatId(data);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "The conversation could not be created.");
    } finally {
      setCreatingChat(false);
    }
  };

  const handleSend = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const content = composer.trim();
    if (!content || sending) return;

    setSendError(null);
    try {
      await sendMessage(content);
      setComposer("");
      void refetch();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "The message could not be sent.");
    }
  };

  return (
    <section className="rounded-[28px] border border-white/10 bg-slate-950/80 p-5 shadow-2xl shadow-black/20">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Direct messages</p>
          {Object.keys(presencePeers).length > 0 && (
            <p className="mt-1 text-xs text-slate-400">
              {Object.entries(presencePeers).map(([id, online]) => `${online ? "Online" : "Offline"} (${id.slice(0, 8)})`).join(" · ")}
            </p>
          )}
          <h2 className="mt-2 text-2xl font-semibold text-white">Your conversations</h2>
          <p className="mt-1 text-sm text-slate-400">Messages are stored in your authenticated Supabase account.</p>
        </div>
        <div className="w-full max-w-md">
          <UserSearch
            currentUserId={userId}
            onSelect={(profile) => void startConversation(profile)}
            placeholder="Search public profiles to start a conversation"
          />
          {creatingChat ? <p className="mt-2 text-xs text-slate-400" role="status">Opening conversation…</p> : null}
          {createError ? <p className="mt-2 text-xs text-rose-300" role="alert">{createError}</p> : null}
        </div>
      </div>

      <div className="mt-5 grid min-h-[420px] gap-4 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.6fr)]">
        <nav aria-label="Conversations" className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-3">
          {chatsLoading && !chats.length ? (
            <p className="px-3 py-4 text-sm text-slate-400" role="status">Loading conversations…</p>
          ) : null}
          {!chatsLoading && !chats.length && !chatsError ? (
            <p className="px-3 py-4 text-sm text-slate-400">No conversations yet. Search for a public profile to start one.</p>
          ) : null}
          {chatsError ? <p className="px-3 py-4 text-sm text-rose-300" role="alert">{chatsError}</p> : null}
          {chats.map(({ chat, profile }) => {
            const title = profileName(profile);
            const selected = chat.id === selectedChatId;
            return (
              <button
                key={chat.id}
                type="button"
                aria-current={selected ? "page" : undefined}
                onClick={() => setSelectedChatId(chat.id)}
                className={`w-full rounded-xl px-3 py-3 text-left transition ${selected ? "bg-indigo-500/20 text-white" : "text-slate-300 hover:bg-white/5"}`}
              >
                <span className="block truncate font-medium">{title}</span>
                <span className="mt-1 block text-xs text-slate-500">Direct message</span>
              </button>
            );
          })}
        </nav>

        <div className="flex min-h-[420px] flex-col rounded-2xl border border-slate-800 bg-slate-900/40">
          {selectedChat ? (
            <>
              <header className="border-b border-slate-800 px-4 py-3">
                <h3 className="font-semibold text-white">{profileName(selectedChat.profile)}</h3>
                {selectedChat.profile?.username ? (
                  <p className="text-xs text-slate-400">@{selectedChat.profile.username}</p>
                ) : null}
              </header>

              <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
                {hasMore ? (
                  <div className="text-center">
                    <button
                      type="button"
                      onClick={loadMore}
                      disabled={messagesLoading}
                      className="rounded-full border border-slate-700 px-3 py-1.5 text-xs text-slate-300 disabled:opacity-50"
                    >
                      {messagesLoading ? "Loading…" : "Load earlier messages"}
                    </button>
                  </div>
                ) : null}
                {messagesLoading && !messages.length ? (
                  <p className="py-8 text-center text-sm text-slate-400" role="status">Loading messages…</p>
                ) : null}
                {!messagesLoading && !messages.length && !messagesError ? (
                  <p className="py-8 text-center text-sm text-slate-400">This conversation is ready. Send the first message.</p>
                ) : null}
                {messages.map((message) => {
                  const ownMessage = message.sender_id === userId;
                  return (
                    <div key={message.id} className={`flex ${ownMessage ? "justify-end" : "justify-start"}`}>
                      <article className={`max-w-[85%] rounded-2xl px-4 py-3 ${ownMessage ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-100"}`}>
                        <p className="whitespace-pre-wrap break-words text-sm">{message.content}</p>
                        <time className="mt-1 block text-right text-[10px] opacity-70" dateTime={message.created_at}>
                          {new Date(message.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                        </time>
                      </article>
                    </div>
                  );
                })}
                {Object.entries(readReceipts).length > 0 && (
                  <p className="text-[10px] text-slate-500" role="status">
                    Read: {Object.values(readReceipts).map((t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })).join(", ")}
                  </p>
                )}
                {Object.values(typingPeers).some(Boolean) && (
                  <p className="text-xs text-slate-400 italic" role="status">Someone is typing…</p>
                )}
                {messagesError ? <p className="text-sm text-rose-300" role="alert">{messagesError}</p> : null}
              </div>

              <form onSubmit={(event) => void handleSend(event)} className="border-t border-slate-800 p-3">
                <label htmlFor="direct-message-composer" className="sr-only">Message</label>
                <div className="flex gap-2">
                  <textarea
                    id="direct-message-composer"
                    value={composer}
                    onChange={(event) => setComposer(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        event.currentTarget.form?.requestSubmit();
                      }
                    }}
                    maxLength={4096}
                    rows={2}
                    placeholder="Write a message…"
                    className="min-h-12 flex-1 resize-y rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-400"
                  />
                  <button
                    type="submit"
                    disabled={!composer.trim() || sending}
                    className="self-end rounded-xl bg-indigo-500 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {sending ? "Sending…" : "Send"}
                  </button>
                </div>
                <div className="mt-1 flex justify-between text-xs text-slate-500">
                  <span>{sendError ? <span role="alert" className="text-rose-300">{sendError}</span> : "Enter to send · Shift+Enter for a new line"}</span>
                  <span>{composer.length}/4096</span>
                </div>
              </form>
            </>
          ) : (
            <div className="grid flex-1 place-items-center p-6 text-center text-sm text-slate-400">
              Select a conversation or search for a public profile.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
