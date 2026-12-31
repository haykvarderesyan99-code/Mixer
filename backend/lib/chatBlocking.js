import { Op } from "sequelize";
import { parseSupabaseUserId } from "./supabaseChatAccess.js";

/**
 * Supabase chat rooms are UUID-native, while the existing block table uses
 * legacy numeric user ids. Resolve both UUIDs through the authoritative
 * supabase_id mapping before checking the mutual block relationship.
 */
export function createBlockedUserChecker(models) {
    return async function isBlockedEitherWay({ blockerUserId, blockedUserId }) {
        if (!models?.User || !models?.Block) return true;
        const a = parseSupabaseUserId(blockerUserId);
        const b = parseSupabaseUserId(blockedUserId);
        if (!a || !b) return true;
        const [userA, userB] = await Promise.all([
            models.User.findOne({ where: { supabase_id: a }, attributes: ["id"] }),
            models.User.findOne({ where: { supabase_id: b }, attributes: ["id"] }),
        ]);
        // An unlinked account is denied rather than creating a silent bypass.
        if (!userA || !userB) return true;
        return Boolean(await models.Block.findOne({
            where: {
                [Op.or]: [
                    { blockerId: userA.id, blockedId: userB.id },
                    { blockerId: userB.id, blockedId: userA.id },
                ],
            },
        }));
    };
}
