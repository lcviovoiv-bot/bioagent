import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createServer, get, type ClientRequest } from "node:http";
import { once } from "node:events";
import { createRequire, syncBuiltinESMExports } from "node:module";
import type { ChildProcess } from "node:child_process";
import { NodeNextRequest } from "next/dist/server/base-http/node";
import { NextRequestAdapter, signalFromNodeResponse } from "next/dist/server/web/spec-extension/adapters/next-request";
import { pipeToNodeResponse } from "next/dist/server/pipe-readable";

async function withDeadline<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// This is a real TCP client and Next's Node adapters around the route, not a
// running/deployed Next server. All DB and blob writes stay in a private temp cwd.
test("disconnecting a TCP delivery client aborts and reaps its archive process", { timeout: 120_000 }, async () => {
  const originalCwd = process.cwd();
  const originalDb = process.env.DATABASE_URL;
  const originalTestMode = process.env.BIOGENIUS_TEST_MODE;
  const tempParent = resolve(tmpdir());
  const temp = await mkdtemp(join(tempParent, "delivery-disconnect-"));
  assert.equal(dirname(temp), tempParent);
  const dbUrl = `file:${join(temp, "test.db").replaceAll("\\", "/")}`;
  const require = createRequire(import.meta.url);
  const childProcess = require("node:child_process") as typeof import("node:child_process");
  const originalSpawn = childProcess.spawn;
  let archive: ChildProcess | undefined;
  let killCalled = false;
  let archiveClosed: Promise<void> | undefined;
  let clientRequest: ClientRequest | undefined;
  let bridgeTask: Promise<void> | undefined;
  let server: ReturnType<typeof createServer> | undefined;
  let prisma: (typeof import("../src/lib/db"))["prisma"] | undefined;

  try {
    process.env.DATABASE_URL = dbUrl;
    process.env.BIOGENIUS_TEST_MODE = "1";
    const { DatabaseSync } = await import("node:sqlite");
    new DatabaseSync(join(temp, "test.db")).close();
    childProcess.execFileSync(process.execPath, [resolve(originalCwd, "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
      cwd: originalCwd, env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe", timeout: 30_000,
    });
    process.chdir(temp);
    // Observe the real spawned process; do not replace it with a fake.
    (childProcess as { spawn: typeof childProcess.spawn }).spawn = ((...args: Parameters<typeof originalSpawn>) => {
      const child = originalSpawn(...args);
      if (args[0] === "tar") {
        archive = child;
        archiveClosed = new Promise<void>((done) => child.once("close", () => done()));
        const kill = child.kill.bind(child);
        child.kill = ((signal?: NodeJS.Signals | number) => { killCalled = true; return kill(signal); }) as typeof child.kill;
      }
      return child;
    }) as typeof childProcess.spawn;
    syncBuiltinESMExports();
    ({ prisma } = await import("../src/lib/db"));
    const token = "temporary-delivery-session";
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const user = await prisma.user.create({ data: { id: "download-user", nickname: "download-user", orgName: "test", phone: "13900000080" } });
    const project = await prisma.project.create({ data: { userId: user.id, name: "test" } });
    await prisma.session.create({ data: { userId: user.id, tokenHash, expiresAt: new Date(Date.now() + 60_000) } });
    const jobId = "download-disconnect-job";
    await prisma.job.create({ data: { id: jobId, userId: user.id, projectId: project.id, pipelineId: "bulk-rnaseq-v1", adapter: "local", status: "completed", cpus: 2, memMb: 4000, timeSec: 600 } });
    const outDir = join(temp, "blobs", user.id, project.id, jobId, "out");
    await mkdir(outDir, { recursive: true });
    // Larger than socket buffers and incompressible, so the client can abort
    // before tar has completed instead of racing a tiny, buffered archive.
    await writeFile(join(outDir, "payload.bin"), randomBytes(32 * 1024 * 1024));
    const { GET } = await import("../src/app/api/jobs/[id]/download/route");
    server = createServer((req, res) => {
      bridgeTask = (async () => {
        const signal = signalFromNodeResponse(res);
        const request = NextRequestAdapter.fromNodeNextRequest(new NodeNextRequest(req), signal);
        const response = await GET(request, { params: Promise.resolve({ id: jobId }) });
        res.statusCode = response.status;
        response.headers.forEach((value, key) => res.setHeader(key, value));
        if (response.body) await pipeToNodeResponse(response.body, res);
        else res.end();
      })().catch(() => { res.destroy(); });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await withDeadline(new Promise<void>((resolveClient, rejectClient) => {
      clientRequest = get({ host: "127.0.0.1", port: address.port, path: `/api/jobs/${jobId}/download`, headers: { "x-auth-token": token } }, (response) => {
        try {
          assert.equal(response.statusCode, 200);
          assert.equal(response.headers["content-type"], "application/gzip");
          response.once("data", (chunk: Buffer) => {
            try {
              assert.ok(chunk.length > 0);
              assert.ok(archive && archive.exitCode === null && archive.signalCode === null, "archive must still be running when the client disconnects");
              response.destroy();
              resolveClient();
            } catch (error) { response.destroy(); rejectClient(error); }
          });
          response.once("error", rejectClient);
        } catch (error) { response.destroy(); rejectClient(error); }
      });
      clientRequest.once("error", rejectClient);
    }), 10_000, "client did not receive the first response chunk");
    assert.ok(archiveClosed, "the route must have spawned tar");
    await withDeadline(archiveClosed, 10_000, "archive did not close after disconnect");
    assert.equal(killCalled, true, "disconnect must trigger archive termination");
    assert.ok(archive?.exitCode !== 0 || archive?.signalCode !== null, "archive must not finish successfully after abort");
  } finally {
    let cleanupError: unknown;
    let safeToRemove = true;
    try {
      clientRequest?.destroy();
      if (server) {
        const closing = new Promise<void>((done) => server!.close(() => done()));
        server.closeAllConnections();
        await withDeadline(closing, 10_000, "HTTP server did not close");
      }
      if (bridgeTask) await withDeadline(bridgeTask, 10_000, "HTTP bridge did not finish");
    } catch (error) {
      cleanupError = error;
      safeToRemove = false;
    }
    try {
      if (archive && archive.exitCode === null && archive.signalCode === null) archive.kill();
      if (archiveClosed) await withDeadline(archiveClosed, 10_000, "archive did not close during cleanup");
    } catch (error) {
      cleanupError ??= error;
      safeToRemove = false;
    }
    try {
      await prisma?.$disconnect();
    } catch (error) {
      cleanupError ??= error;
      safeToRemove = false;
    } finally {
      (childProcess as { spawn: typeof childProcess.spawn }).spawn = originalSpawn;
      syncBuiltinESMExports();
      process.chdir(originalCwd);
      if (originalDb === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = originalDb;
      if (originalTestMode === undefined) delete process.env.BIOGENIUS_TEST_MODE; else process.env.BIOGENIUS_TEST_MODE = originalTestMode;
    }
    if (safeToRemove) await rm(temp, { recursive: true, force: true });
    if (cleanupError) throw cleanupError;
  }
});
