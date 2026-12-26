import express from "express";
import init from "./media.provider.js";
import { mediaUpload, verifyUploadedMedia } from "../../lib/upload.js";

export const mediaRouter = express.Router();

const { mediaController } = init.controllers;
const { isAuthenticated } = init.middlewares;

mediaRouter.use(isAuthenticated);

mediaRouter.post("/upload", mediaUpload.single("file"), verifyUploadedMedia, mediaController.upload);
mediaRouter.get("/sign", mediaController.signUrl);
