import { parseSupabaseUserId } from "../../lib/supabaseChatAccess.js";
import { GroupRequestError } from "./groups.service.js";

const MAX_MEMBERS = 50;
const MIN_IDEMPOTENCY_KEY_LENGTH = 8;
const MAX_IDEMPOTENCY_KEY_LENGTH = 128;
const MAX_NAME_LENGTH = 80;

function invalidRequest() {
    return new GroupRequestError(400, "group_invalid_input", "Invalid group request.");
}

export class GroupsController {
    constructor(service) {
        this.service = service;
        this.createGroup = this.createGroup.bind(this);
    }

    async createGroup(req, res) {
        try {
            const creatorSupabaseId = parseSupabaseUserId(req.supabaseUserId);
            if (!creatorSupabaseId) {
                return res.status(401).json({ message: "Authentication required.", code: "unauthorized" });
            }

            const body = req.body ?? {};
            if (typeof body !== "object" || Array.isArray(body) || !Array.isArray(body.participantIds)) {
                throw invalidRequest();
            }

            const participantIds = [];
            const seen = new Set();
            for (const value of body.participantIds) {
                const uuid = parseSupabaseUserId(value);
                if (!uuid) throw invalidRequest();
                if (seen.has(uuid)) continue;
                seen.add(uuid);
                participantIds.push(uuid);
            }

            const memberIds = new Set([creatorSupabaseId, ...participantIds]);
            if (memberIds.size < 2 || memberIds.size > MAX_MEMBERS) throw invalidRequest();

            if (typeof body.idempotencyKey !== "string") throw invalidRequest();
            const idempotencyKey = body.idempotencyKey.trim();
            if (
                idempotencyKey.length < MIN_IDEMPOTENCY_KEY_LENGTH ||
                idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH
            ) {
                throw invalidRequest();
            }

            let name = null;
            if (body.name !== undefined && body.name !== null) {
                if (typeof body.name !== "string") throw invalidRequest();
                name = body.name.trim();
                if (name.length > MAX_NAME_LENGTH) throw invalidRequest();
                if (name.length === 0) name = null;
            }

            const result = await this.service.createGroup({
                creatorSupabaseId,
                participantIds,
                idempotencyKey,
                name,
            });

            return res.status(result.created ? 201 : 200).json({
                chatId: result.chatId,
                created: result.created,
                memberCount: result.memberCount,
            });
        } catch (error) {
            if (error instanceof GroupRequestError) {
                return res.status(error.status).json({ message: error.message, code: error.code });
            }
            console.error("Group creation failed.", { name: error?.name ?? "UnknownError" });
            return res.status(503).json({
                message: "Group creation is temporarily unavailable.",
                code: "group_creation_unavailable",
            });
        }
    }
}