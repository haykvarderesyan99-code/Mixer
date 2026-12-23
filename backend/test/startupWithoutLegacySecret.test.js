import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function startServer({ port, dbName }) {
    const env = { ...process.env, NODE_ENV: "production", PORT: String(port), DB_NAME: dbName, CLIENT_ORIGIN: "http://localhost:5173" };
    delete env.JWT_SECRET;
    // Run from the OS temp dir so backend/.env is NOT auto-loaded; the intended
    // production configuration must not depend on the removed legacy secret.
    const isolated = fs.mkdtempSync(path.join(os.tmpdir(), "mixer-startup-"));
    const child = spawn(process.execPath, [path.join(backendDir, "index.js")], {
        cwd: isolated,
        env,
        stdio: ["ignore", "pipe", "pipe"],
    });
    return new Promise((resolve) => {
        let out = "";
        const done = (result) => { resolve(result); };
        const timer = setTimeout(() => done({ child, ok: false, out, reason: "timeout" }), 15000);
        child.stdout.on("data", (d) => {
            out += d.toString();
            if (out.includes("Server started")) { clearTimeout(timer); done({ child, ok: true, out }); }
        });
        child.stderr.on("data", (d) => { out += d.toString(); });
        child.once("exit", (code) => { clearTimeout(timer); done({ child, ok: false, out, reason: `exit ${code}` }); });
    });
}

test("backend starts in production without legacy JWT_SECRET and serves /health", async () => {
    const port = 46000 + Math.floor(Math.random() * 2000);
    const dbName = `.tmp-startup-${randomUUID()}.sqlite`;
    const dbPath = path.join(backendDir, "data", dbName);
    const result = await startServer({ port, dbName });
    try {
        assert.equal(result.ok, true, `server failed to start: ${result.out}`);
        const health = await fetch(`http://127.0.0.1:${port}/health`);
        assert.equal(health.status, 200);
        assert.deepEqual(await health.json(), { status: "ok" });
    } finally {
        if (result.child && !result.child.killed) result.child.kill("SIGTERM");
        try { fs.rmSync(dbPath, { force: true }); } catch {}
        try { fs.rmSync(isolated, { recursive: true, force: true }); } catch {}
    }
});
