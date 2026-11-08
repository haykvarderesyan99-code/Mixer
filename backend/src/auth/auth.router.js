import express from "express";
import init from "./auth.provider.js";
import { authLimiter } from "../../middlewares/rateLimiter.js";

export const authRouter = express.Router();

const { authController } = init.controllers;
const { isAuthenticated } = init.middlewares;
const { signupPipe } = init.pipes;

const {
    signupValidator,
    signinValidator,
} = init.validators;

authRouter.post(
    "/signup",
    [authLimiter, signupValidator, signupPipe],
    authController.signup
);
authRouter.post("/signin", authLimiter, signinValidator, authController.signin);

authRouter.get("/user", isAuthenticated, authController.getUser);