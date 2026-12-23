import express from "express";
import init from "./chat.provider.js";
import { getVersion, setVersion } from "./version.store.js";

export const chatRouter = express.Router();

const { chatController } = init.controllers;
const { chatService } = init.services;
const { isAuthenticated } = init.middlewares;
const {
    getMessageValidator,
    sendMessageValidator,
    readMessageValidator,
    loadChatValidator,
    deleteChatValidator,
    deleteMessageValidator,
} = init.validators;

chatRouter.use(isAuthenticated);

export function createRequireChatMember(chatService) {
    return async function requireChatMemberFromRoute(req, res, next) {
    const rawChatId = req.params.chatId;
    if (typeof rawChatId !== "string" || !/^[1-9]\d*$/.test(rawChatId)) {
        return res.status(400).send({ message: "Invalid chat id." });
    }
    const chatId = Number(rawChatId);
    if (!Number.isSafeInteger(chatId) || chatId <= 0) {
        return res.status(400).send({ message: "Invalid chat id." });
    }
    try {
        const isMember = await chatService.isMember(chatId, req.user.id);
        if (!isMember) return res.status(403).send({ message: "Forbidden" });
        req.chatId = chatId;
        return next();
    } catch {
        return res.status(503).send({ message: "Chat access could not be verified." });
    }
    };
}

export const requireChatMemberFromRoute = createRequireChatMember(chatService);

chatRouter.get("/", chatController.loadChats);

chatRouter.post("/dm", loadChatValidator, chatController.loadChat);

chatRouter.get(
    "/:chatId/messages",
    getMessageValidator,
    chatController.getMessages
);

chatRouter.post(
    "/:chatId/messages",
    sendMessageValidator,
    chatController.sendMessage
);

chatRouter.post(
    "/:chatId/read",
    readMessageValidator,
    chatController.readMessage
);

chatRouter.delete(
    "/:chatId/messages/:messageId",
    deleteMessageValidator,
    chatController.deleteMessage
);

chatRouter.delete("/:chatId", deleteChatValidator, chatController.deleteChat);

chatRouter.get("/:chatId/version", requireChatMemberFromRoute, async (req, res) => {
    try {
        const chatId = req.chatId;
        const version = await getVersion(chatId);
        return res.status(200).send({ version });
    } catch (err) {
        console.error(err);
        return res.status(500).send({ message: "Failed to get version" });
    }
});

chatRouter.post("/:chatId/version", requireChatMemberFromRoute, async (req, res) => {
    try {
        const chatId = req.chatId;
        const { version } = req.body;
        if (typeof version !== "string" || version.length === 0 || version.length > 64) {
            return res.status(400).send({ message: "A valid version is required." });
        }
        const saved = await setVersion(chatId, version);
        return res.status(200).send({ version: saved });
    } catch (err) {
        console.error(err);
        return res.status(500).send({ message: "Failed to set version" });
    }
});
