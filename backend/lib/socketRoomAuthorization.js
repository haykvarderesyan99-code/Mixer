import { parseSupabaseChatId, parseSupabaseUserId } from "./supabaseChatAccess.js";

export async function isSocketAuthorizedForRoom(chatGateway, socket, chatId) {
    const parsedChatId = parseSupabaseChatId(chatId);
    const userId = parseSupabaseUserId(socket?.data?.resolvedUserId);
    const accessToken = typeof socket?.data?.accessToken === "string"
        ? socket.data.accessToken
        : "";
    if (!parsedChatId || !userId || !accessToken) return false;

    try {
        return await chatGateway.isMember({
            chatId: parsedChatId,
            userId,
            accessToken,
        });
    } catch {
        return false;
    }
}

export async function pruneAndGetAuthorizedRecipients({
    io,
    chatGateway,
    chatId,
    room,
    excludeSocketId,
}) {
    const recipients = await io.in(room).fetchSockets();
    const authorized = [];

    await Promise.all(recipients.map(async (recipient) => {
        if (excludeSocketId && recipient.id === excludeSocketId) return;
        if (await isSocketAuthorizedForRoom(chatGateway, recipient, chatId)) {
            authorized.push(recipient);
        } else {
            recipient.leave(room);
        }
    }));

    return authorized;
}

export async function deliverAuthorizedRoomEvent({
    io,
    chatGateway,
    sender,
    chatId,
    room,
    event,
    payload,
}) {
    if (!(await isSocketAuthorizedForRoom(chatGateway, sender, chatId))) {
        await sender.leave(room);
        return false;
    }

    const recipients = await pruneAndGetAuthorizedRecipients({
        io,
        chatGateway,
        chatId,
        room,
        excludeSocketId: sender.id,
    });

    recipients.forEach((recipient) => {
        recipient.emit(event, {
            ...payload,
            room: chatId,
            from: sender.data.resolvedUserId,
        });
    });
    return true;
}

export async function joinAuthorizedCallRoom({
    io,
    chatGateway,
    socket,
    chatId,
    room,
}) {
    if (!(await isSocketAuthorizedForRoom(chatGateway, socket, chatId))) {
        await socket.leave(room);
        return false;
    }
    await socket.join(room);
    socket.emit("call:joined", { room: chatId });

    const existingPeers = await pruneAndGetAuthorizedRecipients({
        io,
        chatGateway,
        chatId,
        room,
        excludeSocketId: socket.id,
    });
    existingPeers.forEach((peer) => {
        peer.emit("call:peer-joined", { room: chatId });
    });
    return true;
}
