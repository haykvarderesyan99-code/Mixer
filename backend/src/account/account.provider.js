import models from "../../config/database/index.js";
import bcrypt from "bcrypt";
import { AccountController } from "./account.controller.js";
import { AccountService } from "./account.service.js";
import { requireLinkedSupabaseUser } from "../../middlewares/identityAuthentication.js";
import { filterPrivateAccountData } from "../../middlewares/privacy.js";
import { Op } from "sequelize";
import { SAFE_USER } from "../../lib/attributes.js";
import { BcryptService } from "./bcrypt.service.js";
import updateBioValidator from "./validators/update-bio.validator.js";
import { chatService } from "../chat/chat.provider.js";
import { sequelize } from "../../config/database/database.config.js";

const bcryptService = new BcryptService(bcrypt);
const accountService = new AccountService(
    models.User,
    models.Follow,
    models.Post,
    models.Comment,
    models.PostReaction,
    bcryptService,
    chatService,
    sequelize,
    Op,
    SAFE_USER,
    models.Block
);
const accountController = new AccountController(accountService);

const loader = {};

loader.models = {
    User: models.User,
    Follow: models.Follow,
};

loader.services = {
    accountService,
    bcryptService,
};

loader.controllers = {
    accountController,
};

loader.middlewares = {
    isAuthenticated: requireLinkedSupabaseUser,
    filterPrivateAccountData: filterPrivateAccountData(models.Follow),
};

loader.validators = {
    updateBioValidator,
};

export default loader;
