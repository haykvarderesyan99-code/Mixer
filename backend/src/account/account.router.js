import express from "express";
import init from "./account.provider.js";
import { upload, verifyUploadedImage } from "../../lib/upload.js";
import { accountLimiter } from "../../middlewares/rateLimiter.js";

const { accountController } = init.controllers;
const { isAuthenticated, filterPrivateAccountData } = init.middlewares;
const { updateBioValidator } = init.validators;

export const accountRouter = express.Router();

accountRouter.use(isAuthenticated);

accountRouter.patch("/privacy", accountLimiter, accountController.setAccountPrivacy);

accountRouter.patch(
    "/settings/password",
    accountLimiter,
    accountController.changeUserPassword
);

accountRouter.patch(
    "/avatar",
    accountLimiter,
    upload.single("profile-pic"),
    verifyUploadedImage,
    accountController.handleAvatarUpload
);

accountRouter.patch("/bio", accountLimiter, updateBioValidator, accountController.updateBio);

accountRouter.patch("/theme", accountLimiter, accountController.updateTheme);

accountRouter.get("/settings", accountLimiter, accountController.getUserSettings);

accountRouter.patch("/settings", accountLimiter, accountController.updateUserSettings);

accountRouter.delete(
    "/",
    accountLimiter,
    accountController.deleteAccount
);

accountRouter.get("/search/:text", accountController.searchUsers);

accountRouter.get("/:username", filterPrivateAccountData, accountController.getUserInfo);
