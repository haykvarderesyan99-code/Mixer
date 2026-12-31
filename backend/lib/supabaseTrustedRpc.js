/**
 * Backend-only client for the trusted Supabase group-creation RPC.
 *
 * The service-role key is read server-side, is never sent to the browser, and
 * is never logged. Callers must keep this module server-side.
 */
const DEFAULT_TIMEOUT_MS = 10_000;

function unconfiguredError() {
    const error = new Error("Supabase trusted RPC is not configured.");
    error.code = "supabase_rpc_unconfigured";
    error.status = 503;
    return error;
}

export function createSupabaseTrustedRpcClient({
    supabaseUrl = process.env.SUPABASE_URL,
    serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
    fetcher = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
    return {
        async createGroup({ creatorId, memberIds, idempotencyKey, name }) {
            if (!supabaseUrl || !serviceRoleKey) throw unconfiguredError();
            if (!creatorId || !Array.isArray(memberIds) || memberIds.length < 2) {
                const error = new Error("Invalid group creation input.");
                error.code = "22023";
                throw error;
            }

            const response = await fetcher(
                `${supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/create_group_chat_trusted`,
                {
                    method: "POST",
                    headers: {
                        apikey: serviceRoleKey,
                        Authorization: `Bearer ${serviceRoleKey}`,
                        "Content-Type": "application/json",
                        Accept: "application/json",
                    },
                    body: JSON.stringify({
                        p_creator_id: creatorId,
                        p_member_ids: memberIds,
                        p_idempotency_key: idempotencyKey,
                        p_name: name ?? null,
                    }),
                    signal: AbortSignal.timeout(timeoutMs),
                },
            );

            const payload = await response.json().catch(() => null);
            if (!response.ok) {
                const error = new Error(payload?.message ?? "Supabase RPC failed.");
                // The RPC's SQLSTATE travels in the JSON body. A bare HTTP auth
                // failure is an infrastructure/config problem, not a 42501 replay.
                error.code = typeof payload?.code === "string" ? payload.code : "503";
                throw error;
            }

            const row = Array.isArray(payload) ? payload[0] : payload;
            if (!row || typeof row.chat_id !== "string" || row.chat_id.length === 0) {
                const error = new Error("Malformed group creation response.");
                error.code = "500";
                throw error;
            }

            return {
                chatId: row.chat_id,
                created: Boolean(row.created),
                memberCount: Number.isInteger(row.member_count) ? row.member_count : undefined,
            };
        },
    };
}