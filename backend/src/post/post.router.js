import express from "express";
import init from "./post.provider.js";
import { mediaUpload, verifyUploadedMedia } from "../../lib/upload.js";

export const postRouter = express.Router();

const { postController } = init.controllers;
const { isAuthenticated } = init.middlewares;
const { deletePostValidator, updatePostValidator, likeValidator } = init.validators;

postRouter.use(isAuthenticated);

postRouter.get("/", postController.getFeed);
postRouter.get("/search/:query", postController.searchPosts);
postRouter.post(
    "/",
    mediaUpload.single("image"),
    verifyUploadedMedia,
    postController.createNewPost
);
postRouter.post("/:postId/likes", likeValidator, postController.like);
postRouter.get("/:postId/likes", postController.getAllLikes);
postRouter.get("/saved", postController.getSavedPosts);
postRouter.post("/:postId/save", postController.savePost);
postRouter.delete("/:postId/save", postController.unsavePost);
postRouter.get("/:postId", postController.getPostInfo);
postRouter.get("/:postId/media/sign", postController.signPostMedia);
postRouter.patch("/:postId", updatePostValidator, postController.updatePost);
postRouter.delete("/:postId", deletePostValidator, postController.deletePost);
