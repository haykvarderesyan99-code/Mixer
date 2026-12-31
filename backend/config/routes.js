import { authRouter } from "../src/auth/auth.router.js";
import { accountRouter } from "../src/account/account.router.js";
import { followRouter } from "../src/follow/follow.router.js";
import { blockRouter } from "../src/follow/block.router.js";
import { notificationRouter } from "../src/notification/notification.router.js";
import { postRouter } from "../src/post/post.router.js";
import { commentRouter } from "../src/comment/comment.router.js";
import { chatRouter } from "../src/chat/chat.router.js";
import { aiRouter } from "../src/ai/ai.router.js";
import { callsRouter } from "../src/calls/calls.router.js";
import { mediaRouter } from "../src/media/media.router.js";
import { academyRouter } from "../src/academy/academy.router.js";
import { groupsRouter } from "../src/groups/groups.router.js";

export default function (app) {
    app.use('/auth', authRouter);
    app.use('/account', accountRouter);
    app.use('/follow', followRouter);
    app.use('/blocks', blockRouter);
    app.use('/notifications', notificationRouter);
    app.use('/posts', postRouter);
    app.use("/posts/:postId/comments", commentRouter);
    app.use("/chats", chatRouter);
    app.use("/ai", aiRouter);
    app.use("/calls", callsRouter);
    app.use("/media", mediaRouter);
    app.use("/academy", academyRouter);
    app.use("/groups", groupsRouter);
}