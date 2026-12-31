import express from "express";
import { GroupsController } from "./groups.controller.js";
import { GroupCreationService } from "./groups.service.js";
import { IdentityService } from "../auth/identity.service.js";
import { BlockService } from "../follow/block.service.js";
import { createSupabaseTrustedRpcClient } from "../../lib/supabaseTrustedRpc.js";
import { requireLinkedSupabaseUser } from "../../middlewares/identityAuthentication.js";
import models from "../../config/database/index.js";
import { SAFE_USER } from "../../lib/attributes.js";

export function createGroupsRouter({
    models: modelsOverride = models,
    identityService: identityOverride,
    blockService: blockOverride,
    rpcClient,
    isAuthenticated,
} = {}) {
    const userModel = modelsOverride.User;
    const identityService = identityOverride ?? new IdentityService(userModel);
    const blockService =
        blockOverride ?? new BlockService(modelsOverride.Block, modelsOverride.Follow, userModel, SAFE_USER);
    const client = rpcClient ?? createSupabaseTrustedRpcClient();
    const authentication = isAuthenticated ?? requireLinkedSupabaseUser;

    const service = new GroupCreationService({
        followModel: modelsOverride.Follow,
        blockService,
        identityService,
        rpcClient: client,
    });
    const controller = new GroupsController(service);

    const router = express.Router();
    router.use(authentication);
    router.post("/", controller.createGroup);
    return router;
}

const groupsRouter = createGroupsRouter();
export { groupsRouter };
export default groupsRouter;