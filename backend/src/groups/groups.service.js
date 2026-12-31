import { parseSupabaseUserId } from "../../lib/supabaseChatAccess.js";

export class GroupRequestError extends Error {
    constructor(status, code, message) {
        super(message);
        this.name = "GroupRequestError";
        this.status = status;
        this.code = code;
    }
}

const GENERIC_PARTICIPANT_MESSAGE = "Group creation is unavailable for these participants.";
const GENERIC_PARTICIPANT_CODE = "group_participant_unavailable";

const TRUTHY = new Set([true, 1, "1"]);

export class GroupCreationService {
    constructor({ followModel, blockService, identityService, rpcClient, maxMembers = 50 }) {
        this.followModel = followModel;
        this.blockService = blockService;
        this.identityService = identityService;
        this.rpcClient = rpcClient;
        this.maxMembers = maxMembers;
    }

    async createGroup({ creatorSupabaseId, participantIds, idempotencyKey, name }) {
        const creatorUuid = parseSupabaseUserId(creatorSupabaseId);
        if (!creatorUuid) {
            throw new GroupRequestError(403, GENERIC_PARTICIPANT_CODE, GENERIC_PARTICIPANT_MESSAGE);
        }

        const creator = await this.identityService.resolveSupabaseUser(creatorUuid);
        if (!creator) {
            throw new GroupRequestError(403, GENERIC_PARTICIPANT_CODE, GENERIC_PARTICIPANT_MESSAGE);
        }

        if (!Array.isArray(participantIds)) {
            throw new GroupRequestError(400, "group_invalid_input", "Invalid group request.");
        }

        const requested = [];
        const seen = new Set();
        for (const value of participantIds) {
            const uuid = parseSupabaseUserId(value);
            if (!uuid) {
                throw new GroupRequestError(400, "group_invalid_input", "Invalid group request.");
            }
            if (seen.has(uuid)) continue;
            seen.add(uuid);
            requested.push(uuid);
        }

        const memberIds = [creatorUuid, ...requested.filter((id) => id !== creatorUuid)];
        if (memberIds.length < 2 || memberIds.length > this.maxMembers) {
            throw new GroupRequestError(400, "group_invalid_input", "Invalid group request.");
        }

        for (const participantUuid of memberIds) {
            if (participantUuid === creatorUuid) continue;

            const participant = await this.identityService.resolveSupabaseUser(participantUuid);
            if (!participant) {
                throw new GroupRequestError(403, GENERIC_PARTICIPANT_CODE, GENERIC_PARTICIPANT_MESSAGE);
            }

            if (await this.blockService.isBlockedEitherWay(creator.id, participant.id)) {
                throw new GroupRequestError(403, GENERIC_PARTICIPANT_CODE, GENERIC_PARTICIPANT_MESSAGE);
            }

            const isPrivate = TRUTHY.has(participant.isAccountPrivate);
            if (isPrivate) {
                const approvedFollow = await this.followModel.findOne({
                    where: { from: creator.id, to: participant.id, approved: true },
                });
                if (!approvedFollow) {
                    throw new GroupRequestError(403, GENERIC_PARTICIPANT_CODE, GENERIC_PARTICIPANT_MESSAGE);
                }
            }
        }

        try {
            const result = await this.rpcClient.createGroup({
                creatorId: creatorUuid,
                memberIds,
                idempotencyKey,
                name: name || null,
            });
            return {
                chatId: result.chatId,
                created: Boolean(result.created),
                memberCount: Number.isInteger(result.memberCount) ? result.memberCount : memberIds.length,
            };
        } catch (error) {
            if (error instanceof GroupRequestError) throw error;
            const code = typeof error?.code === "string" ? error.code : "";
            if (code === "22023") {
                throw new GroupRequestError(400, "group_invalid_request", "The group request could not be completed.");
            }
            if (code === "42501") {
                throw new GroupRequestError(403, "group_not_authorized", "Group creation is not authorized.");
            }
            throw new GroupRequestError(503, "group_creation_unavailable", "Group creation is temporarily unavailable.");
        }
    }
}