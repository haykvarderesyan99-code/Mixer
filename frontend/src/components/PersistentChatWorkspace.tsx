import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useSocket } from "../hooks/useSocket";
import UserSearch from "./UserSearch";
import { useChats } from "../hooks/useChats";
import { chatPreview, chatTimestamp } from "../lib/chatActivity";
import { useMessages } from "../hooks/useMessages";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth-context";
import { createGroup } from "../api";
import type { Profile } from "../types/database";

type Props = { userId: string };

function profileName(profile: Profile | null) {
  return profile?.display_name || profile?.username || "Private profile";
}

function chatTitle(chat: { profiles: Profile[]; chat: { name?: string | null; direct_participant_low?: string | null } }) {
  if (chat.chat.name) return chat.chat.name;
  if (chat.profiles.length === 1) return profileName(chat.profiles[0] ?? null);
  if (chat.profiles.length === 2) return `${profileName(chat.profiles[0] ?? null)} and ${profileName(chat.profiles[1] ?? null)}`;
  return `${chat.profiles[0] ? profileName(chat.profiles[0]) : "Group"} + ${chat.profiles.length - 1} more`;
}

/** Supabase PostgrestError values are plain objects, so read `.message` directly. */
function chatErrorMessage(err: unknown, fallback: string): string {
  const record = (typeof err === "object" && err !== null ? err : {}) as { message?: unknown; code?: unknown };
  const message = typeof record.message === "string" ? record.message : "";
  const code = typeof record.code === "string" ? record.code : "";
  if (code === "42703" || code === "PGRST202" || /does not exist|Could not find the function/i.test(message)) {
    return "Chat integration pending — required Supabase migrations (0002, 0003, 0005, 0006, 0008, 0009) are not applied to this project. Messaging will be available once migrations are applied.";
  }
  return message || fallback;
}

export default function PersistentChatWorkspace({ userId }: Props) {
  const [searchParams, setSearchParams] = useSearchParams();
  const startNewChat = searchParams.get("new") === "1";
  const { chats, loading: chatsLoading, error: chatsError, refetch, markChatRead } = useChats(userId);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [composer, setComposer] = useState("");
  const [creatingChat, setCreatingChat] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [allMembers, setAllMembers] = useState<Profile[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [memberSearchError, setMemberSearchError] = useState<string | null>(null);
  const [groupName, setGroupName] = useState("");
  const groupSubmittingRef = useRef(false);

  // Group creation is intentionally disabled until the backend owns the
  // authorization decision. The Supabase RPC cannot read the canonical
  // follow/block/privacy graph (backend SQLite), and profiles.is_private is a
  // stale copy that is never written by the app, so an RPC check would be
  // unsound. See HYPERVERSA_SOCIAL_GRAPH_RECONCILIATION.md §2–§3.
  const GROUP_PENDING =
    "Group creation is pending backend integration. The current Supabase RPC cannot enforce the canonical follow/block/privacy graph, so groups are not created yet.";

  const selectedChat = chats.find(({ chat }) => chat.id === selectedChatId) ?? chats[0] ?? null;
  // Map partner user id -> display name so presence/typing never surface raw UUIDs.
  const partnerNameByUser = useMemo(() => {
    const map = new Map<string, string>();
    for (const { profiles } of chats) {
      for (const profile of profiles) {
        if (profile?.id) map.set(profile.id, profileName(profile));
      }
    }
    return map;
  }, [chats]);
  const {
    messages,
    loading: messagesLoading,
    loadingMore,
    sending,
    error: messagesError,
    hasMore,
    loadMore,
    sendMessage,
    refetch: refetchMessages,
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
    onMessage: (payload) => {
      if (payload.chatId !== activeChatIdRef.current) return;
      // Persisted messages are the source of truth; refresh timestamps/order
      // from the database instead of trusting a transient socket copy.
      void refetchMessages();
    },
    onTyping: (payload) => {
      if (payload.chatId !== activeChatIdRef.current || !payload.userId || payload.userId === userId) return;
      // Merge per-peer entries so typing from one peer never wipes presence or
      // read receipts belonging to another user.
      setTypingPeers((prev) => ({ ...prev, [payload.userId]: payload.isTyping }));
    },
    onPresence: (payload) => {
      if (payload.chatId !== activeChatIdRef.current || !payload.userId || payload.userId === userId) return;
      setPresencePeers((prev) => ({ ...prev, [payload.userId as string]: payload.online }));
    },
    onRead: (payload) => {
      if (payload.chatId !== activeChatIdRef.current || !payload.userId || payload.userId === userId) return;
      setReadReceipts((prev) => ({ ...prev, [payload.userId]: payload.readAt }));
    },
  });

  const activeChatId = selectedChat?.chat.id ?? null;
  const selectChat = (nextChatId: string) => {
    setSelectedChatId(nextChatId);
    setTypingPeers({});
    setPresencePeers({});
    setReadReceipts({});
    setSendError(null);
    setCreateError(null);
  };

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
    typingSentRef.current = false;
    if (!activeChatId) return;
    socket.joinChat(activeChatId);
    socket.subscribePresence(activeChatId);
    return () => {
      socket.sendTyping(activeChatId, false);
      socket.leaveChat(activeChatId);
    };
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

  // When the peer's newest message arrives, emit a read receipt for it and
  // persist the read marker for cross-device/cross-refresh consistency.
  useEffect(() => {
    if (!activeChatId || messages.length === 0) return;
    const latest = messages[messages.length - 1];
    if (latest.sender_id === userId) return;
    socket.sendRead(activeChatId, String(latest.id));
    void (async () => {
      const { data: memberData, error } = await supabase
        .from("chat_members")
        .select("last_read_at")
        .eq("chat_id", activeChatId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) return;
      if (memberData?.last_read_at === latest.created_at) {
        markChatRead(activeChatId, latest.created_at);
        return;
      }
      const { error: updateError } = await supabase
        .from("chat_members")
        .update({ last_read_at: latest.created_at })
        .eq("chat_id", activeChatId)
        .eq("user_id", userId);
      if (!updateError) markChatRead(activeChatId, latest.created_at);
    })();
  }, [messages, activeChatId, userId, socket, markChatRead]);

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
      selectChat(data);
    } catch (err) {
      setCreateError(chatErrorMessage(err, "The conversation could not be created."));
    } finally {
      setCreatingChat(false);
    }
  };

  const handleSend = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const content = composer.trim();
    if (!content || sending || !activeChatId) return;

    setSendError(null);
    try {
      await sendMessage(content);
      socket.sendTyping(activeChatId, false);
      typingSentRef.current = false;
      setComposer("");
      void refetch();
    } catch (err) {
      setSendError(chatErrorMessage(err, "The message could not be sent."));
    }
  };

  const loadGroupMembers = async (query: string) => {
    setMembersLoading(true);
    setMemberSearchError(null);
    try {
      let userQuery = supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url, bio, created_at, is_private");
      if (query.trim()) {
        const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
        userQuery = supabase
          .from("profiles")
          .select("id, username, display_name, avatar_url, bio, created_at, is_private")
          .or(`username.ilike.${pattern},display_name.ilike.${pattern}`)
          .limit(50);
      }
      const { data, error: queryError } = await userQuery;
      if (queryError) throw queryError;
      const memberProfiles = (data as Profile[]).filter((profile) => profile.id !== userId);
      setAllMembers(memberProfiles);
    } catch (err) {
      setMemberSearchError(err instanceof Error ? err.message : "Could not load members.");
    } finally {
      setMembersLoading(false);
    }
  };

  const startGroup = async () => {
    // The control is intentionally disabled until the trusted database function
    // and its service_role-only privileges are independently verified and
    // approved. This handler is the ready-to-enable path: it never sends a
    // creator id, uses one idempotency key per attempt, and refreshes the
    // conversation list on success.
    if (groupSubmittingRef.current) return;
    if (selectedMembers.length < 1) {
      setCreateError("Select at least one person to add.");
      return;
    }
    groupSubmittingRef.current = true;
    setCreateError(null);
    try {
      const idempotencyKey = crypto.randomUUID();
      const result = await createGroup({
        participantIds: selectedMembers,
        name: groupName.trim() || null,
        idempotencyKey,
      });
      if (!result?.chatId) throw new Error("The group could not be created.");
      await refetch();
      selectChat(result.chatId);
      setCreatingGroup(false);
      setSelectedMembers([]);
      setGroupName("");
    } catch (err) {
      setCreateError(chatErrorMessage(err, "The group could not be created."));
    } finally {
      groupSubmittingRef.current = false;
    }
  };

  return (
    <section id="mixer-conversations" className="scroll-mt-24 rounded-[28px] border border-white/10 bg-slate-950/80 p-5 shadow-2xl shadow-black/20">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Direct messages</p>
          {Object.keys(presencePeers).length > 0 && (
            <p className="mt-1 text-xs text-slate-400">
              {Object.entries(presencePeers).map(([id, online]) => `${partnerNameByUser.get(id) ?? "Partner"} · ${online ? "online" : "offline"}`).join(" · ")}
            </p>
          )}
          <h2 className="mt-2 text-2xl font-semibold text-white">Your conversations</h2>
          <p className="mt-1 text-sm text-slate-400">Messages are stored in your authenticated Supabase account.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setCreatingGroup(true);
              setMemberSearch("");
              setAllMembers([]);
              setMembersLoading(true);
              setMemberSearchError(null);
              void loadGroupMembers("");
            }}
            className="rounded-full border border-indigo-400/40 bg-indigo-500/10 px-4 py-2 text-sm font-semibold text-indigo-200 transition hover:bg-indigo-500/20"
          >
            New group
          </button>
          <div className="w-full max-w-md">
            <UserSearch
              currentUserId={userId}
              autoFocus={startNewChat}
              onSelect={(profile) => {
                void startConversation(profile);
                if (startNewChat) setSearchParams((prev) => { prev.delete("new"); return prev; }, { replace: true });
              }}
              placeholder="Search public profiles to start a conversation"
            />
            {creatingChat ? <p className="mt-2 text-xs text-slate-400" role="status">Opening conversation…</p> : null}
            {createError ? <p className="mt-2 text-xs text-rose-300" role="alert">{createError}</p> : null}
          </div>
        </div>

        {creatingGroup && (
          <div className="mt-4 space-y-3 rounded-2xl border border-indigo-400/40 bg-indigo-500/10 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-white">Create group chat</p>
              <button
                type="button"
                onClick={() => { setCreatingGroup(false); }}
                className="text-xs text-slate-300 underline"
              >
                Close
              </button>
            </div>
            <input
              type="search"
              value={memberSearch}
              onChange={(event) => {
                setMemberSearch(event.target.value);
                if (event.target.value.trim()) void loadGroupMembers(event.target.value);
              }}
              placeholder="Search people to add…"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-400"
            />
            {membersLoading && !allMembers.length ? <p className="text-xs text-slate-400" role="status">Loading members…</p> : null}
            {memberSearchError ? <p className="text-xs text-rose-300" role="alert">{memberSearchError}</p> : null}
            {!membersLoading && !memberSearchError && allMembers.length === 0 && !memberSearch ? (
              <p className="text-xs text-slate-400">Search for people to add to the group.</p>
            ) : null}
            {allMembers.length > 0 && (
              <ul className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-slate-700 bg-slate-950/60">
                {allMembers.map((profile) => {
                  const selected = selectedMembers.includes(profile.id);
                  return (
                    <li key={profile.id}>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedMembers((previous) =>
                            previous.includes(profile.id)
                              ? previous.filter((id) => id !== profile.id)
                              : [...previous, profile.id],
                          )
                        }
                        className={`flex w-full items-center gap-3 px-3 py-2 text-left transition ${selected ? "bg-indigo-500/30 text-white" : "text-slate-300 hover:bg-white/5"}`}
                      >
                        <span className="h-8 w-8 shrink-0 rounded-full bg-gradient-to-br from-indigo-500 to-pink-500 flex items-center justify-center text-sm font-bold text-white">
                          {(profile.display_name ?? profile.username ?? "?")[0].toUpperCase()}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{profileName(profile)}</span>
                          {profile.username ? <span className="block truncate text-xs text-slate-400">@{profile.username}</span> : null}
                        </span>
                        <span className="text-xs">{selected ? "Selected" : "Add"}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {selectedMembers.length > 0 && (
              <p className="text-xs text-slate-300">
                Selected: {selectedMembers.length} other{selectedMembers.length === 1 ? "" : "s"} + you
              </p>
            )}
            <label className="block text-xs font-medium text-slate-300">
              Group name (optional)
              <input
                type="text"
                value={groupName}
                onChange={(event) => setGroupName(event.target.value)}
                maxLength={80}
                placeholder="e.g. Project team"
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-400"
              />
            </label>
            <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-100">
              {GROUP_PENDING}
            </div>
            <button
              type="button"
              onClick={startGroup}
              disabled
              aria-disabled="true"
              title="Group creation is disabled until the trusted database function and its privileges are independently verified and approved."
              className="w-full rounded-full border border-slate-700 px-4 py-2 text-sm font-semibold text-slate-400"
            >
              Group creation pending
            </button>
          </div>
        )}
      </div>

      <div className="mt-5 grid min-h-[420px] gap-4 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.6fr)]">
        <nav aria-label="Conversations" className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-3">
          {chatsLoading && !chats.length ? (
            <p className="px-3 py-4 text-sm text-slate-400" role="status">Loading conversations…</p>
          ) : null}
          {!chatsLoading && !chats.length && !chatsError ? (
            <p className="px-3 py-4 text-sm text-slate-400">No conversations yet. Search for a public profile to start one.</p>
          ) : null}
          {chatsError ? (
            <div className="space-y-2 px-3 py-4 text-sm text-rose-300" role="alert">
              <p>{chatsError}</p>
              <button type="button" onClick={() => void refetch()} className="text-xs underline">
                Retry conversations
              </button>
            </div>
          ) : null}
          {chats.map(({ chat, profiles, activity }) => {
            const title = chatTitle({ chat, profiles });
            const selected = chat.id === selectedChatId;
            const isGroup = profiles.length > 1;
            const preview = chatPreview(activity.lastMessage, userId);
            const when = activity.lastMessage ? chatTimestamp(activity.lastMessage.created_at) : "";
            return (
              <button
                key={chat.id}
                type="button"
                aria-current={selected ? "page" : undefined}
                onClick={() => selectChat(chat.id)}
                className={`w-full rounded-xl px-3 py-3 text-left transition ${selected ? "bg-indigo-500/20 text-white" : "text-slate-300 hover:bg-white/5"}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
                  {activity.unreadCount > 0 ? (
             <span
               className="shrink-0 rounded-full bg-pink-500 px-2 py-0.5 text-[10px] font-bold text-white"
               aria-label={`${activity.unreadCount} unread message${activity.unreadCount === 1 ? "" : "s"}`}
             >
               {activity.unreadCount > 99 ? "99+" : activity.unreadCount}
             </span>
                  ) : null}
                </span>
                <span className="mt-1 flex items-center justify-between gap-2 text-xs">
                         <span className={`min-w-0 flex-1 truncate ${activity.unreadCount > 0 ? "text-slate-200" : "text-slate-500"}`}>
             {preview ?? (isGroup ? "Group" : "Direct message")}
                  </span>
                  {when ? <span className="shrink-0 text-[10px] text-slate-500">{when}</span> : null}
                </span>
              </button>
            );
          })}
        </nav>

        <div className="flex min-h-[420px] flex-col rounded-2xl border border-slate-800 bg-slate-900/40">
          {selectedChat ? (
            <>
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
                <div>
                  <h3 className="font-semibold text-white">{chatTitle(selectedChat)}</h3>
                  {selectedChat.profiles.length === 1 && selectedChat.profiles[0]?.username ? (
                    <p className="text-xs text-slate-400">@{selectedChat.profiles[0].username}</p>
                  ) : null}
                  {selectedChat.profiles.length > 1 && (
                    <details className="mt-1 text-xs text-slate-400">
                      <summary className="cursor-pointer">{selectedChat.profiles.length} participants</summary>
                      <ul className="mt-1 space-y-1">
                        {selectedChat.profiles.map((profile) => (
                          <li key={profile.id} className="flex items-center gap-2">
                            <span>{profileName(profile)}</span>
                            {profile.username ? <span className="text-slate-500">@{profile.username}</span> : null}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!session?.access_token}
                    onClick={() => {
                      window.dispatchEvent(new CustomEvent("mixer:start-call", {
                        detail: {
                          room: selectedChat.chat.id,
                          mode: "Voice",
                          contactName: chatTitle(selectedChat),
                        },
                      }));
                    }}
                    className="rounded-full border border-emerald-500/40 px-3 py-1.5 text-xs font-semibold text-emerald-300 disabled:opacity-40"
                  >
                    Voice call
                  </button>
                  <button
                    type="button"
                    disabled={!session?.access_token}
                    onClick={() => {
                      window.dispatchEvent(new CustomEvent("mixer:start-call", {
                        detail: {
                          room: selectedChat.chat.id,
                          mode: "Video",
                          contactName: chatTitle(selectedChat),
                        },
                      }));
                    }}
                    className="rounded-full border border-indigo-500/40 px-3 py-1.5 text-xs font-semibold text-indigo-300 disabled:opacity-40"
                  >
                    Video call
                  </button>
                </div>
              </header>

              <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
                {hasMore ? (
                  <div className="text-center">
                    <button
                      type="button"
                      onClick={loadMore}
                      disabled={loadingMore}
                      className="rounded-full border border-slate-700 px-3 py-1.5 text-xs text-slate-300 disabled:opacity-50"
                    >
                      {loadingMore ? "Loading…" : "Load earlier messages"}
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
                {messagesError ? (
                  <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
                    <p>{messagesError}</p>
                    <button
                      type="button"
                      onClick={() => void refetchMessages()}
                      className="mt-1 text-xs underline"
                    >
                      Retry loading messages
                    </button>
                  </div>
                ) : null}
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
