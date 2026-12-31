import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import { PostController } from "../src/post/post.controller.js";
import { CommentController } from "../src/comment/comment.controller.js";
import { CommentService } from "../src/comment/comment.service.js";

async function createHttpHarness({ postController, commentController }) {
    const app = express();
    app.use(express.json({ limit: "32kb" }));
    app.use((req, _res, next) => {
        // Simulate identity middleware: numeric legacy id is derived server-side.
        req.user = { id: 1 };
        next();
    });
    if (postController) app.post("/posts", postController.createNewPost);
    if (commentController) app.post("/posts/:postId/comments", commentController.addComment);
    app.use((error, _req, res, _next) => {
        res.status(500).json({ message: "Internal server error." });
    });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const request = (route, body) => new Promise((resolve, reject) => {
        const payload = JSON.stringify(body);
        const req = http.request({
            host: "127.0.0.1", port, path: route, method: "POST",
            headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) },
        }, (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
        });
        req.on("error", reject);
        req.end(payload);
    });
    return { server, request };
}

const close = (server) => new Promise((resolve) => server.close(resolve));

test("createNewPost bounds and validates tags and title", async () => {
    let createCalls = 0;
    const service = {
        async createPost(...args) { createCalls += 1; return { id: 10, args }; },
        async findPost(id) { return { id }; },
    };
    const harness = await createHttpHarness({ postController: new PostController(service) });
    try {
        for (const [body, expected] of [
            [{ title: "hello", tags: "{not-json" }, 400],
            [{ title: "hello", tags: "nope" }, 400],
            [{ title: "hello", tags: "x".repeat(9000) }, 400],
            [{ title: "hello", tags: JSON.stringify(Array.from({ length: 51 }, (_, i) => `tag${i}`)) }, 400],
            [{ title: "hello", tags: ["ok", 1] }, 400],
            [{ title: "hello", tags: ["x".repeat(65)] }, 400],
            [{ title: "  " }, 400],
            [{ title: "x".repeat(256) }, 400],
            [{ title: "hello", tags: null }, 201],
            [{ title: "hello" }, 201],
            [{ title: "hello", tags: ["one", "two"] }, 201],
        ]) {
            const response = await harness.request("/posts", body);
            assert.equal(response.status, expected, JSON.stringify(body).slice(0, 80));
        }
        assert.equal(createCalls, 3);
    } finally {
        await close(harness.server);
    }
});

test("addComment validates text/IDs, returns not-found for unknown posts, and permits comments on public posts", async () => {
    const service = {
        // The controller resolves the post through the visibility-aware lookup
        // before creating a comment; mirror that contract in the mock.
        async getPostForViewer(_userId, postId) {
            if (String(postId) === "999999") return null;
            return { id: Number(postId), authorId: 1 };
        },
        async createComment(postId, userId, text) {
            if (postId === "999999") {
                const error = new Error("Post not found.");
                error.status = 404;
                throw error;
            }
            return { postId, userId, text };
        },
    };
    const harness = await createHttpHarness({ commentController: new CommentController(service) });
    try {
        for (const [route, body, expected] of [
            ["/posts/not-an-id/comments", { text: "hi" }, 400],
            ["/posts/55/comments", { text: "   " }, 400],
            ["/posts/55/comments", {}, 400],
            ["/posts/55/comments", { text: 42 }, 400],
            ["/posts/55/comments", { text: "x".repeat(4097) }, 400],
            ["/posts/999999/comments", { text: "hi" }, 404],
            ["/posts/55/comments", { text: "permitted public comment" }, 201],
        ]) {
            assert.equal((await harness.request(route, body)).status, expected);
        }
    } finally {
        await close(harness.server);
    }
});

test("CommentService checks post existence before inserting comments", async () => {
    let inserts = 0;
    const service = new CommentService(null, { async create() { inserts += 1; return { async reload() { return { id: 1 }; } }; } }, null, [], {
        async findByPk(id) { return id === "55" ? { id: 55 } : null; },
    });
    await assert.rejects(service.createComment("999999", 1, "text"), (error) => error.status === 404);
    assert.equal(inserts, 0);
    await service.createComment("55", 2, "public comment");
    assert.equal(inserts, 1);
});
