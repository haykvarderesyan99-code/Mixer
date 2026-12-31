import express from "express";
import init from "./follow.provider.js";

export const followRouter = express.Router();

const { followController } = init.controllers;
const { isAuthenticated } = init.middlewares;
const { acceptRequestValidator, declineRequestValidator, followValidator } =
    init.validators;

followRouter.use(isAuthenticated);

followRouter.get("/requests", followController.getRequests);
followRouter.patch(
    "/requests/accept/:id",
    acceptRequestValidator,
    followController.acceptRequest
);
followRouter.patch(
    "/requests/decline/:id",
    declineRequestValidator,
    followController.declineRequest
);
followRouter.get("/followers/:id", followController.getFollowers);
followRouter.get("/following/:id", followController.getFollowing);
followRouter.get("/resolve/:supabaseUuid", (req, res, next) =>
    followController.resolveTarget(req, res, init.services.identityService).catch(next)
);
followRouter.get("/status/:id", followController.getStatus);
followRouter.post("/:id", followValidator, followController.follow);
followRouter.delete("/:id", followController.unfollow);
