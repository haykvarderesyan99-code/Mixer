import { Op } from "sequelize";

export class ChatService {
    constructor(
        chatModel,
        memberModel,
        userModel,
        messageModel,
        followModel,
        blockModel,
        SAFE_USER,
        sequelize
    ) {
        this.chatModel = chatModel;
        this.memberModel = memberModel;
        this.userModel = userModel;
        this.messageModel = messageModel;
        this.followModel = followModel;
        this.blockModel = blockModel;
        this.SAFE_USER = SAFE_USER;
        this.sequelize = sequelize;
    }

    async getAllChats(userId) {
        const members = await this.memberModel.findAll({
            where: { userId },
            attributes: ["chatId", "lastReadAt"],
            include: [
                {
                    model: this.chatModel,
                    as: "chat",
                    include: [
                        {
                            model: this.memberModel,
                            as: "members",
                            required: true,
                            attributes: ["userId", "lastReadAt"],
                            include: [
                                {
                                    model: this.userModel,
                                    as: "user",
                                    attributes: [
                                        ...this.SAFE_USER,
                                        "deletedAt",
                                    ],
                                    paranoid: false,
                                },
                            ],
                        },
                        {
                            model: this.messageModel,
                            as: "messages",
                            separate: true,
                            limit: 1,
                            order: [["createdAt", "DESC"]],
                            attributes: ["id", "text", "userId", "createdAt"],
                            include: [
                                {
                                    model: this.userModel,
                                    as: "sender",
                                    attributes: [
                                        ...this.SAFE_USER,
                                        "deletedAt",
                                    ],
                                    paranoid: false,
                                },
                            ],
                        },
                    ],
                },
            ],
            order: [["updatedAt", "DESC"]],
        });

        // Block enforcement: drop chats whose partner is blocked in either direction.
        const blockedIds = new Set(await this.getBlockedUserIds(userId));
        const visible = [];
        for (const member of members) {
            const chat = member.chat;
            if (!chat) continue;
            const partnerMember = chat.members.find((m) => m.userId !== userId);
            if (!partnerMember) continue;
            if (blockedIds.has(partnerMember.userId)) continue;
            visible.push(chat);
        }

        // Unread counts: messages created after the member's lastReadAt.
        const chatsWithUnread = [];
        for (const chat of visible) {
            const memberRow = members.find((m) => m.chatId === chat.id);
            const lastReadAt = memberRow?.lastReadAt || null;
            const unreadCount = await this.messageModel.count({
                where: {
                    chatId: chat.id,
                    ...(lastReadAt ? { createdAt: { [Op.gt]: lastReadAt } } : {}),
                },
            });
            chatsWithUnread.push({ ...chat.toJSON ? chat.toJSON() : chat, unreadCount });
        }

        return chatsWithUnread;
    }

    /** Ids of users blocked in either direction relative to `userId`. */
    async getBlockedUserIds(userId) {
        if (!this.blockModel) return [];
        const rows = await this.blockModel.findAll({
            where: {
                [Op.or]: [{ blockerId: userId }, { blockedId: userId }],
            },
            attributes: ["blockerId", "blockedId"],
        });
        const ids = new Set();
        for (const row of rows) {
            ids.add(row.blockerId === userId ? row.blockedId : row.blockerId);
        }
        return [...ids];
    }

    async isMember(chatId, userId) {
        const member = await this.memberModel.findOne({
            where: { chatId, userId },
        });

        return !!member;
    }

    async getUserMessages(chatId, userId, { limit = 50, offset = 0 } = {}) {
        const isMember = await this.isMember(chatId, userId);
        if (!isMember) return null;

        const { rows, count } = await this.messageModel.findAndCountAll({
            where: { chatId },
            limit,
            offset,
            order: [["createdAt", "ASC"]],
            include: [
                {
                    model: this.userModel,
                    as: "sender",
                    attributes: [...this.SAFE_USER, "deletedAt"],
                    paranoid: false,
                },
            ],
        });
        return { messages: rows, total: count, limit, offset };
    }

    async createMessage(chatId, userId, text) {
        if (!text?.trim()) return null;

        const isMember = await this.isMember(chatId, userId);
        if (!isMember) return null;

        const sender = await this.userModel.findByPk(userId, {
            attributes: ["id", "deletedAt"],
            paranoid: false,
        });

        if (!sender || sender.deletedAt) return null;

        return this.messageModel.create({ chatId, userId, text });
    }

    async getChat(userId, partnerId) {
        const partner = await this.userModel.findByPk(partnerId, {
            attributes: ["id", "deletedAt", "isAccountPrivate"],
            paranoid: false,
        });

        if (!partner || partner.deletedAt) return null;

        const rows = await this.memberModel.findAll({
            where: { userId: [userId, partnerId] },
            attributes: [
                "chatId",
                [
                    this.sequelize.fn("COUNT", this.sequelize.col("userId")),
                    "cnt",
                ],
            ],
            group: ["chatId"],
            having: this.sequelize.literal("COUNT(userId) = 2"),
        });

        const existingChatId = rows?.[0]?.chatId;

        if (existingChatId) {
            return this.chatModel.findByPk(existingChatId, {
                include: [
                    {
                        model: this.memberModel,
                        as: "members",
                        attributes: ["userId", "lastReadAt"],
                        include: [
                            {
                                model: this.userModel,
                                as: "user",
                                attributes: [...this.SAFE_USER, "deletedAt"],
                                paranoid: false,
                            },
                        ],
                    },
                    {
                        model: this.messageModel,
                        as: "messages",
                        separate: true,
                        limit: 1,
                        order: [["createdAt", "DESC"]],
                        attributes: ["id", "text", "userId", "createdAt"],
                        include: [
                            {
                                model: this.userModel,
                                as: "sender",
                                attributes: [...this.SAFE_USER, "deletedAt"],
                                paranoid: false,
                            },
                        ],
                    },
                ],
            });
        }

        return this.sequelize.transaction(async (t) => {
            const chat = await this.chatModel.create({}, { transaction: t });

            await this.memberModel.bulkCreate(
                [
                    { chatId: chat.id, userId },
                    { chatId: chat.id, userId: partnerId },
                ],
                { transaction: t }
            );

            return this.chatModel.findByPk(chat.id, {
                transaction: t,
                include: [
                    {
                        model: this.memberModel,
                        as: "members",
                        attributes: ["userId", "lastReadAt"],
                        include: [
                            {
                                model: this.userModel,
                                as: "user",
                                attributes: [...this.SAFE_USER, "deletedAt"],
                                paranoid: false,
                            },
                        ],
                    },
                    {
                        model: this.messageModel,
                        as: "messages",
                        separate: true,
                        limit: 1,
                        order: [["createdAt", "DESC"]],
                        attributes: ["id", "text", "userId", "createdAt"],
                        include: [
                            {
                                model: this.userModel,
                                as: "sender",
                                attributes: [...this.SAFE_USER, "deletedAt"],
                                paranoid: false,
                            },
                        ],
                    },
                ],
            });
        });
    }

    async canMessageUser(from, to) {
        // Blocked in either direction -> cannot message (privacy/blocking enforcement).
        if (this.blockModel) {
            const { Op } = await import("sequelize");
            const blocked = await this.blockModel.findOne({
                where: { [Op.or]: [{ blockerId: from, blockedId: to }, { blockerId: to, blockedId: from }] },
            });
            if (blocked) return false;
        }

        const partner = await this.userModel.findByPk(to, {
            attributes: ["id", "isAccountPrivate", "deletedAt"],
            paranoid: false,
        });

        if (!partner || partner.deletedAt) return false;

        const isPrivate =
            partner.isAccountPrivate == true ||
            partner.isAccountPrivate == 1 ||
            partner.isAccountPrivate == "1";

        if (!isPrivate) return true;

        const follow = await this.followModel.findOne({
            where: { from, to, approved: 1 },
        });

        return !!follow;
    }

    async findMembers(chatId) {
        return this.memberModel.findAll({ where: { chatId } });
    }

    async markChatRead(chatId, userId) {
        await this.memberModel.update(
            { lastReadAt: new Date() },
            { where: { chatId, userId } }
        );
        return await this.memberModel.findOne({ where: { chatId, userId } });
    }

    async cleanupChatsForDeletedUser(userId, transaction) {
        const rows = await this.memberModel.findAll({
            where: { userId },
            attributes: ["chatId"],
            group: ["chatId"],
            transaction,
        });

        const chatIds = rows.map((row) => row.chatId);
        if (!chatIds.length) return;

        for (const chatId of chatIds) {
            const members = await this.memberModel.findAll({
                where: { chatId },
                attributes: ["userId"],
                include: [
                    {
                        model: this.userModel,
                        as: "user",
                        attributes: ["id", "deletedAt"],
                        paranoid: false,
                        required: true,
                    },
                ],
                transaction,
            });

            if (members.length !== 2) continue;

            const bothDeleted = members.every((m) => !!m.user?.deletedAt);

            if (bothDeleted) {
                await this.chatModel.destroy({
                    where: { id: chatId },
                    transaction,
                    individualHooks: true,
                });
            }
        }
    }

    async findUserByIdIncludingDeleted(userId) {
        return this.userModel.findByPk(userId, {
            attributes: ["id", "deletedAt", "isAccountPrivate"],
            paranoid: false,
        });
    }

    async deleteConversationForUser(chatId, userId) {
        await this.memberModel.destroy({
            where: { chatId, userId },
        });
    }

    async findMessageInChat(chatId, messageId) {
        return this.messageModel.findOne({
            where: { id: messageId, chatId },
            paranoid: false,
        });
    }

    async unsendMessage(chatId, messageId) {
        const msg = await this.findMessageInChat(chatId, messageId);
        if (!msg) return false;

        if (msg.deletedAt) return true;
        await msg.destroy();
        return true;
    }
}
