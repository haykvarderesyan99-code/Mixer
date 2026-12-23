import express from "express";
import init from "./post.provider.js";
import { upload, verifyUploadedImage } from "../../lib/upload.js";

export const postRouter = express.Router();

const { postController } = init.controllers;
const { isAuthenticated } = init.middlewares;
const { deletePostValidator, updatePostValidator, likeValidator } = init.validators;

postRouter.use(isAuthenticated);

postRouter.get("/", postController.getFeed);
postRouter.post(
    "/",
    upload.single("image"),
    verifyUploadedImage,
    postController.createNewPost
);
postRouter.post("/:postId/likes", likeValidator, postController.like);
postRouter.get("/:postId/likes", postController.getAllLikes);
postRouter.get("/saved", postController.getSavedPosts);
postRouter.post("/:postId/save", postController.savePost);
postRouter.delete("/:postId/save", postController.unsavePost);
postRouter.get("/:postId", postController.getPostInfo);
postRouter.patch("/:postId", updatePostValidator, postController.updatePost);
postRouter.delete("/:postId", deletePostValidator, postController.deletePost);
