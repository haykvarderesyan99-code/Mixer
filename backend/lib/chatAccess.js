export function parseChatId(value) {
    if (
        (typeof value !== "number" && typeof value !== "string") ||
        (typeof value === "string" && !/^[1-9]\d*$/.test(value.trim()))
    ) {
        return null;
    }

    const chatId = Number(value);
    return Number.isSafeInteger(chatId) && chatId > 0 ? chatId : null;
}

export async function isChatMember(memberModel, chatId, userId) {
    if (
        !Number.isSafeInteger(chatId) ||
        chatId <= 0 ||
        !Number.isSafeInteger(userId) ||
        userId <= 0
    ) {
        return false;
    }

    return Boolean(await memberModel.findOne({ where: { chatId, userId } }));
}
