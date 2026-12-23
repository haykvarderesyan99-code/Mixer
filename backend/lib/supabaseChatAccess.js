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
} = {}) {
    return {
        async isMember({ chatId, userId, accessToken }) {
            const parsedChatId = parseSupabaseChatId(chatId);
            const parsedUserId = parseSupabaseUserId(userId);
            if (!parsedChatId || !parsedUserId || !accessToken) return false;
            if (!supabaseUrl || !publishableKey) throw new Error("Supabase chat access is not configured.");

            const base = supabaseUrl.replace(/\/$/, "");
            const url = `${base}/rest/v1/chat_members?chat_id=eq.${encodeURIComponent(parsedChatId)}&user_id=eq.${encodeURIComponent(parsedUserId)}&select=user_id&limit=1`;
            const response = await fetcher(url, {
                headers: {
                    apikey: publishableKey,
                    Authorization: `Bearer ${accessToken}`,
                    Accept: "application/json",
                },
                signal: AbortSignal.timeout(5000),
            });
            if (!response.ok) throw new Error(`Membership lookup failed (${response.status}).`);
            const rows = await response.json();
            return Array.isArray(rows) && rows.length === 1;
        },

        async createMessage({ chatId, userId, accessToken, text }) {
            const parsedChatId = parseSupabaseChatId(chatId);
            const parsedUserId = parseSupabaseUserId(userId);
            if (!parsedChatId || !parsedUserId || !accessToken) return null;
            if (typeof text !== "string" || !text.trim() || text.trim().length > 4096) return null;
            if (!supabaseUrl || !publishableKey) throw new Error("Supabase chat access is not configured.");

            const response = await fetcher(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/messages`, {
                method: "POST",
                headers: {
                    apikey: publishableKey,
                    Authorization: `Bearer ${accessToken}`,
                    "Content-Type": "application/json",
                    Accept: "application/json",
                    Prefer: "return=representation",
                },
                body: JSON.stringify({
                    chat_id: parsedChatId,
                    sender_id: parsedUserId,
                    content: text.trim(),
                }),
                signal: AbortSignal.timeout(5000),
            });
            if (!response.ok) throw new Error(`Message persistence failed (${response.status}).`);
            const rows = await response.json();
            return Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
        },
    };
}
