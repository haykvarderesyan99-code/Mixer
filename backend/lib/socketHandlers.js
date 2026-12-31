import { parseSupabaseChatId, parseSupabaseUserId } from "./supabaseChatAccess.js";
import {
    deliverAuthorizedRoomEvent,
    isSocketAuthorizedForRoom,
    joinAuthorizedCallRoom,
    pruneAndGetAuthorizedRecipients,
} from "./socketRoomAuthorization.js";

export function registerMixerSocketHandlers(io, { chatGateway, chatService }) {
    io.on("connection", (socket) => {
        let messageWindowStartedAt = Date.now();
        let messagesInWindow = 0;

        socket.on("call:join", async (data) => {
            const chatId = parseSupabaseChatId(data?.room);
            if (!chatId) return;
            const room = `call:${chatId}`;
            await joinAuthorizedCallRoom({
                io,
                chatGateway,
                socket,
                chatId,
                room,
            });
        });

        socket.on("call:leave", (data) => {
            const chatId = parseSupabaseChatId(data?.room);
            if (!chatId) return;
            socket.leave(`call:${chatId}`);
        });

        for (const event of [
            "call:invite",
            "call:offer",
            "call:answer",
            "call:ice-candidate",
            "call:hangup",
        ]) {
            socket.on(event, async (data) => {
                if (!data || typeof data !== "object" || Array.isArray(data)) return;
                const chatId = parseSupabaseChatId(data.room);
                if (!chatId) return;
                await deliverAuthorizedRoomEvent({
                    io,
                    chatGateway,
                    sender: socket,
                    chatId,
                    room: `call:${chatId}`,
                    event,
                    payload: data,
                });
            });
        }

        socket.on("dm:join", async (data) => {
            const chatId = parseSupabaseChatId(data?.chatId);
            if (!chatId) return;
            const room = `chat:${chatId}`;
            if (!(await isSocketAuthorizedForRoom(chatGateway, socket, chatId))) {
                await socket.leave(room);
                return;
            }
            await socket.join(room);
        });

        socket.on("dm:leave", (data) => {
            const chatId = parseSupabaseChatId(data?.chatId);
            if (!chatId) return;
            socket.leave(`chat:${chatId}`);
        });

        socket.on("dm:message:send", async (data) => {
            try {
                const chatId = parseSupabaseChatId(data?.chatId);
                const text = typeof data?.text === "string" ? data.text.trim() : "";
                if (!chatId || !text || text.length > 4096) {
                    socket.emit("dm:error", { message: "Message is invalid or too long." });
                    return;
                }

                const now = Date.now();
                if (now - messageWindowStartedAt >= 10_000) {
                    messageWindowStartedAt = now;
                    messagesInWindow = 0;
                }
                messagesInWindow += 1;
                if (messagesInWindow > 20) {
                    socket.emit("dm:error", { message: "Too many messages. Please slow down." });
                    return;
                }

                const room = `chat:${chatId}`;
                if (!(await isSocketAuthorizedForRoom(chatGateway, socket, chatId))) {
                    await socket.leave(room);
                    return;
                }

                const userId = parseSupabaseUserId(socket.data.resolvedUserId);
                if (!userId) return;
                const saved = await chatGateway.createMessage({
                    chatId,
                    userId,
                    accessToken: socket.data.accessToken,
                    text,
                });
                if (!saved) return;

                const messagePayload = {
                    id: saved.id,
                    chatId: saved.chat_id,
                    userId: saved.sender_id,
                    text: saved.content,
                    createdAt: saved.created_at,
                };
                // Delivery acknowledgement to the sender: message was persisted.
                socket.emit("dm:message:sent", messagePayload);

                const recipients = await pruneAndGetAuthorizedRecipients({
                    io,
                    chatGateway,
                    chatId,
                    room,
                });
                recipients.forEach((recipient) => {
                    recipient.emit("dm:message:new", messagePayload);
                    recipient.emit("dm:message:delivered", {
                        messageId: saved.id,
                        chatId: saved.chat_id,
                        deliveredAt: new Date().toISOString(),
                    });
                });
            } catch {
                socket.emit("dm:error", { message: "Failed to send message." });
            }
        });

        // ---- Typing indicator (Phase 3C) ----
        // Broadcast only to authorized members of the conversation room; the
        // sender must be a verified member. No client-supplied identity is used.
        socket.on("dm:typing", async (data) => {
            const chatId = parseSupabaseChatId(data?.chatId);
            if (!chatId) return;
            const isTyping = Boolean(data?.isTyping);
            const room = `chat:${chatId}`;
            if (!(await isSocketAuthorizedForRoom(chatGateway, socket, chatId))) {
                await socket.leave(room);
                return;
            }
            const userId = parseSupabaseUserId(socket.data.resolvedUserId);
            if (!userId) return;
            const recipients = await pruneAndGetAuthorizedRecipients({
                io, chatGateway, chatId, room, excludeSocketId: socket.id,
            });
            recipients.forEach((recipient) => {
                recipient.emit("dm:typing", { chatId, userId, isTyping });
            });
        });

        // ---- Read receipt (Phase 3C) ----
        // Recipient acknowledges reading a message; peers get a server-derived
        // receipt. Room membership is enforced server-side. The read marker is
        // persisted to chat_members.lastReadAt for cross-device consistency.
        socket.on("dm:read", async (data) => {
            const chatId = parseSupabaseChatId(data?.chatId);
            if (!chatId) return;
            const messageId = typeof data?.messageId === "string" ? data.messageId.slice(0, 128) : null;
            if (!messageId) return;
            const room = `chat:${chatId}`;
            if (!(await isSocketAuthorizedForRoom(chatGateway, socket, chatId))) {
                await socket.leave(room);
                return;
            }
            const userId = parseSupabaseUserId(socket.data.resolvedUserId);
            if (!userId) return;
            const payload = { chatId, userId, messageId, readAt: new Date().toISOString() };
            const recipients = await pruneAndGetAuthorizedRecipients({
                io, chatGateway, chatId, room, excludeSocketId: socket.id,
            });
            recipients.forEach((recipient) => recipient.emit("dm:read", payload));
            // Read markers are persisted to Supabase chat_members.last_read_at by the
            // client (PersistentChatWorkspace). The legacy SQLite chatService cannot
            // match Supabase UUIDs, so no server-side SQLite write happens here.
        });

        // ---- Presence (Phase 3C) ----
        // Presence is derived from live, authenticated sockets. Subscribe to
        // specific chat rooms only; peers in those rooms receive updates.
        const presenceChats = new Set();
        const broadcastPresence = async (chatId, online) => {
            const room = `chat:${chatId}`;
            const recipients = await pruneAndGetAuthorizedRecipients({ io, chatGateway, chatId, room, excludeSocketId: socket.id });
            recipients.forEach((recipient) => recipient.emit("presence:update", {
                chatId,
                userId: parseSupabaseUserId(socket.data.resolvedUserId),
                online,
            }));
        };
        socket.on("presence:subscribe", async (data) => {
            const chatId = parseSupabaseChatId(data?.chatId);
            if (!chatId) return;
            if (!(await isSocketAuthorizedForRoom(chatGateway, socket, chatId))) return;
            presenceChats.add(chatId);
            await broadcastPresence(chatId, true);
        });
        socket.once("disconnect", () => {
            for (const chatId of presenceChats) {
                void broadcastPresence(chatId, false);
            }
            presenceChats.clear();
        });
    });
}
