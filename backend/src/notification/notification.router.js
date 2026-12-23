import express from "express";
import init from "./notification.provider.js";

export const notificationRouter = express.Router();
const { notificationController } = init.controllers;
const { isAuthenticated } = init.middlewares;
notificationRouter.use(isAuthenticated);
notificationRouter.get("/", notificationController.list);
notificationRouter.get("/unread", notificationController.unreadCount);
notificationRouter.patch("/read-all", notificationController.markAllRead);
notificationRouter.patch("/:id/read", notificationController.markRead);
notificationRouter.delete("/:id", notificationController.remove);
