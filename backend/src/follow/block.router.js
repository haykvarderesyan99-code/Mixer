import express from "express";
import init from "./block.provider.js";

export const blockRouter = express.Router();

const { blockController } = init.controllers;
const { isAuthenticated } = init.middlewares;

blockRouter.use(isAuthenticated);
// GET /blocks — list users the authenticated caller has blocked.
blockRouter.get("/", blockController.getBlocked);
// POST /blocks/:id — block a user (idempotent).
blockRouter.post("/:id", blockController.block);
// DELETE /blocks/:id — unblock a user (idempotent).
blockRouter.delete("/:id", blockController.unblock);
