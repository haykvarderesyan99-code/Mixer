import { verifySupabaseAccessToken } from "../middlewares/supabaseAuthentication.js";
import { parseSupabaseUserId } from "./supabaseChatAccess.js";

export class SocketAuthenticationError extends Error { }

/**
 * Verify the only supported Socket.IO credential: a Supabase Auth access
 * token. Legacy HS256 application JWTs are not accepted, regardless of whether
 * Supabase is configured, and verification errors never fall through to a
 * second credential scheme.
 */
export async function verifySocketToken(token, options = {}) {
    if (!token || typeof token !== "string" || token.length === 0 || token.length > 8192) {
        throw new SocketAuthenticationError("Token is missing or malformed.");
    }

    const claims = await verifySupabaseAccessToken(token, options);
    return { userId: claims.sub, authType: "supabase" };
}

/**
 * Create Socket.IO handshake authentication middleware enforcing the canonical
 * Supabase UUID identity contract. Legacy tokens are rejected at verification.
 */
export function createSocketAuthMiddleware({ verifyToken = verifySocketToken } = {}) {
    return (socket, next) => {
        (async () => {
            try {
                const rawToken = socket?.handshake?.auth?.token;
                const token = typeof rawToken === "string" ? rawToken : "";
                const result = await verifyToken(token);

                if (result.authType !== "supabase") {
                    throw new SocketAuthenticationError("Unsupported socket auth type.");
                }

                const resolvedUserId = parseSupabaseUserId(result.userId);
                if (!resolvedUserId) {
                    throw new SocketAuthenticationError("Invalid Supabase identity.");
                }
                socket.data.userId = resolvedUserId;
                socket.data.authType = "supabase";
                socket.data.accessToken = token;
                socket.data.resolvedUserId = resolvedUserId;
                return next();
            } catch {
                next(new Error("Unauthorized"));
            }
        })();
    };
}
