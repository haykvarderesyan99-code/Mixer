export const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseSupabaseChatId(value) {
    if (typeof value !== "string") return null;
    const chatId = value.trim().toLowerCase();
    return UUID_PATTERN.test(chatId) ? chatId : null;
}

export function parseSupabaseUserId(value) {
    if (typeof value !== "string") return null;
    const userId = value.trim().toLowerCase();
    return UUID_PATTERN.test(userId) ? userId : null;
}

export function createSupabaseChatGateway({
    supabaseUrl = process.env.SUPABASE_URL,
    publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY,
    fetcher = fetch,
    isBlockedEitherWay = null,
} = {}) {
    const restRequest = async (path, { accessToken, method = "GET", body, prefer } = {}) => {
        if (!supabaseUrl || !publishableKey) throw new Error("Supabase chat access is not configured.");
        if (!accessToken) throw new Error("Chat authorization requires a user access token.");
        const headers = {
            apikey: publishableKey,
            Authorization: `Bearer ${accessToken}`,
            Accept: "application/json",
        };
        if (body !== undefined) headers["Content-Type"] = "application/json";
        if (prefer) headers.Prefer = prefer;
        const response = await fetcher(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/${path}`, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error(`Supabase chat request failed (${response.status}).`);
        return await response.json();
    };

    return {
        async isMember({ chatId, userId, accessToken }) {
            const parsedChatId = parseSupabaseChatId(chatId);
            const parsedUserId = parseSupabaseUserId(userId);
            if (!parsedChatId || !parsedUserId || !accessToken) return false;

            // A membership row alone is not sufficient for a 1:1 conversation:
            // the current chat model is direct-only, and a stale/extra member row
            // must not grant access to another user's private conversation.
            const chatRows = await restRequest(
                `chats?id=eq.${encodeURIComponent(parsedChatId)}&select=id,created_by,direct_participant_low,direct_participant_high&limit=1`,
                { accessToken },
            );
            if (!Array.isArray(chatRows) || chatRows.length !== 1) return false;
            const chat = chatRows[0];
            const low = parseSupabaseUserId(chat.direct_participant_low);
            const high = parseSupabaseUserId(chat.direct_participant_high);
            if (!low || !high || low === high || (parsedUserId !== low && parsedUserId !== high)) return false;

            const memberRows = await restRequest(
                `chat_members?chat_id=eq.${encodeURIComponent(parsedChatId)}&user_id=eq.${encodeURIComponent(parsedUserId)}&select=user_id&limit=1`,
                { accessToken },
            );
            if (!Array.isArray(memberRows) || memberRows.length !== 1) return false;

            if (typeof isBlockedEitherWay === "function") {
                const otherUserId = parsedUserId === low ? high : low;
                if (await isBlockedEitherWay({ blockerUserId: parsedUserId, blockedUserId: otherUserId })) return false;
            }
            return true;
        },

        async createMessage({ chatId, userId, accessToken, text }) {
            const parsedChatId = parseSupabaseChatId(chatId);
            const parsedUserId = parseSupabaseUserId(userId);
            if (!parsedChatId || !parsedUserId || !accessToken) return null;
            if (typeof text !== "string" || !text.trim() || text.trim().length > 4096) return null;
            if (!supabaseUrl || !publishableKey) throw new Error("Supabase chat access is not configured.");

            const rows = await restRequest("messages", {
                method: "POST",
                accessToken,
                prefer: "return=representation",
                body: {
                    chat_id: parsedChatId,
                    sender_id: parsedUserId,
                    content: text.trim(),
                },
            });
            return Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
        },
    };
}
