/** Real TCP/worker cancellation while JSZip is processing data.
 * The test preload depends on JSZip 3.10.2 private compression workers.
 * Its progress messages also pass through the production worker listener; they
 * are test instrumentation, not part of the application protocol.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, get } from "node:http";
import { once } from "node:events";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import JSZip from "jszip";
import { NodeNextRequest } from "next/dist/server/base-http/node";
import { NextRequestAdapter, signalFromNodeResponse } from "next/dist/server/web/spec-extension/adapters/next-request";

const tempParent = resolve(tmpdir());
const temp = mkdtempSync(join(tempParent, "archive-active-disconnect-"));
assert.equal(dirname(temp), tempParent);
const dbPath = join(temp, "test.db");
const artifactRoot = join(temp, "artifacts");
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.DATABASE_URL = `file:${dbPath.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_ARTIFACT_ROOT = artifactRoot;
process.env.SESSION_SECRET = "archive-active-disconnect-session";
process.env.BIOGENIUS_CONTROL_PROXY = "0";

const requireBuiltin = createRequire(join(process.cwd(), "package.json"));
const threads: typeof import("node:worker_threads") = requireBuiltin("node:worker_threads");
const NativeWorker = threads.Worker;
const preload = join(process.cwd(), "tests/fixtures/archive-progress-preload.cjs");
type Phase = "compression" | "extraction";
type Progress = { __archiveTestProgress: Phase; percent: number; bytes?: number };
type Tracked = { progress: Map<Phase, Promise<Progress>>; exit: Promise<number>; worker: import("node:worker_threads").Worker; errors: Error[]; terminateCalls: number };
let activeBlock: Phase | "none" = "none";
let tracked: Tracked | undefined;
let workerCreated: ((worker: Tracked) => void) | undefined;
const workers = new Set<import("node:worker_threads").Worker>();
let prisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
let stageRunArtifact: typeof import("../src/lib/agent/runtime/artifact-storage").stageRunArtifact;
let GET: typeof import("../src/app/api/agent-runs/[id]/artifacts/archive/route").GET;

async function bounded<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), 10_000);
    })]);
  } finally { if (timer) clearTimeout(timer); }
}

class InstrumentedWorker extends NativeWorker {
  constructor(filename: string | URL, options: import("node:worker_threads").WorkerOptions = {}) {
    const gate = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
    super(filename, {
      ...options,
      execArgv: ["--require", preload],
      workerData: { ...options.workerData, __archiveProgressProbe: { gate, block: activeBlock } },
    });
    workers.add(this);
    const resolves = new Map<Phase, (value: Progress) => void>();
    const progress = new Map<Phase, Promise<Progress>>();
    for (const phase of ["compression", "extraction"] as const) {
      progress.set(phase, new Promise<Progress>((resolve) => { resolves.set(phase, resolve); }));
    }
    this.on("message", (message: Progress) => {
      if (message?.__archiveTestProgress) resolves.get(message.__archiveTestProgress)?.(message);
    });
    const errors: Error[] = [];
    this.on("error", (error) => errors.push(error));
    const exit = new Promise<number>((resolve) => this.once("exit", (code) => { workers.delete(this); resolve(code); }));
    const current: Tracked = { worker: this, progress, exit, errors, terminateCalls: 0 };
    const terminate = this.terminate.bind(this);
    this.terminate = () => { current.terminateCalls++; return terminate(); };
    tracked = current;
    workerCreated?.(tracked);
  }
}

before(async () => {
  try {
    const sqlite = await import("node:sqlite");
    const db = new sqlite.DatabaseSync(dbPath);
    db.close();
    execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
      env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL }, stdio: "pipe", timeout: 60_000,
    });
    Object.defineProperty(threads, "Worker", { configurable: true, writable: true, value: InstrumentedWorker });
    syncBuiltinESMExports();
    ({ prisma } = await import("../src/lib/db"));
    ({ createUserSession, SESSION_COOKIE } = await import("../src/lib/auth"));
    ({ stageRunArtifact } = await import("../src/lib/agent/runtime/artifact-storage"));
    ({ GET } = await import("../src/app/api/agent-runs/[id]/artifacts/archive/route"));
  } catch (error) {
    Object.defineProperty(threads, "Worker", { configurable: true, writable: true, value: NativeWorker });
    syncBuiltinESMExports();
    throw error;
  }
});

after(async () => {
  Object.defineProperty(threads, "Worker", { configurable: true, writable: true, value: NativeWorker });
  syncBuiltinESMExports();
  try {
    const results = await Promise.allSettled([
      ...[...workers].map((worker) => bounded(worker.terminate(), "worker cleanup")),
      ...(prisma ? [bounded(prisma.$disconnect(), "database cleanup")] : []),
    ]);
    const failures = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failures.length) throw new AggregateError(failures.map((failure) => failure.reason), "archive test cleanup failed");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

let seq = 0;
async function fixture() {
  const id = ++seq;
  const ownerId = `active-disconnect-${id}`;
  await prisma.user.create({ data: { id: ownerId, nickname: "archive", orgName: "test", phone: `138${String(id).padStart(8, "0")}` } });
  const project = await prisma.project.create({ data: { userId: ownerId, name: "test" } });
  const run = await prisma.agentRun.create({ data: { userId: ownerId, projectId: project.id, status: "completed", engineVersion: "v1", idempotencyKey: `active-${id}`, inputHash: "a".repeat(64) } });
  const bytes = randomBytes(2 * 1024 * 1024);
  const manifest = await stageRunArtifact({ runId: run.id, ownerUserId: ownerId, projectId: project.id, name: "payload.bin", mediaType: "application/octet-stream", bytes, origin: { kind: "worker", runId: run.id } });
  const artifact = await prisma.agentArtifact.create({ data: { runId: run.id, ownerUserId: ownerId, projectId: project.id, name: "payload.bin", uri: manifest.uri, mediaType: "application/octet-stream", sizeBytes: BigInt(manifest.sizeBytes), sha256: manifest.sha256 } });
  return { run, artifact, bytes, token: await createUserSession(ownerId) };
}

async function exercise(block: Phase | "none") {
  const fx = await fixture();
  activeBlock = block;
  tracked = undefined;
  const created = new Promise<Tracked>((resolve) => { workerCreated = resolve; });
  let signalAborted!: () => void;
  const aborted = new Promise<void>((resolve) => { signalAborted = resolve; });
  let resolveRoute!: (response: Response) => void;
  let rejectRoute!: (error: unknown) => void;
  const route = new Promise<Response>((resolve, reject) => { resolveRoute = resolve; rejectRoute = reject; });
  void route.catch(() => undefined);
  let task: Promise<void> | undefined;
  const server = createServer((incoming, outgoing) => {
    const signal = signalFromNodeResponse(outgoing);
    const req = NextRequestAdapter.fromNodeNextRequest(new NodeNextRequest(incoming), signal);
    req.signal.addEventListener("abort", signalAborted, { once: true });
    task = GET(req, { params: Promise.resolve({ id: fx.run.id }) }).then(async (response) => {
      resolveRoute(response);
      if (!outgoing.destroyed) {
        outgoing.writeHead(response.status, Object.fromEntries(response.headers));
        outgoing.end(Buffer.from(await response.clone().arrayBuffer()));
      }
    }, rejectRoute);
  });
  let client: ReturnType<typeof get> | undefined;
  try {
    server.listen(0, "127.0.0.1");
    await bounded(once(server, "listening"), "server listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = new Promise<import("node:http").IncomingMessage>((resolve) => {
      client = get({ hostname: "127.0.0.1", port: address.port, path: `/api/agent-runs/${fx.run.id}/artifacts/archive?ids=${fx.artifact.id}`, headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(fx.token)}` } }, resolve);
      client.on("error", () => undefined);
    });
    // The server invokes the real route, which creates the real Node worker.
    // Wait for construction without assuming when DB and file reads finish.
    const current = await bounded(created, "worker creation");
    const compression = await bounded(current.progress.get("compression")!, "compression progress");
    assert.ok(compression.percent > 0 && compression.percent < 100 && (compression.bytes ?? 0) > 0);
    if (block !== "compression") {
      const extraction = await bounded(current.progress.get("extraction")!, "extraction progress");
      assert.ok(extraction.percent > 0 && extraction.percent < 100);
    }
    if (block === "none") {
      const incoming = await bounded(response, "positive HTTP response");
      assert.equal(incoming.statusCode, 200);
      const body = (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
        return Buffer.concat(chunks);
      })();
      let bytes: Buffer;
      try {
        bytes = await bounded(body, "positive response body");
      } catch (error) {
        incoming.destroy();
        await bounded(body.catch(() => undefined), "positive response body cleanup");
        throw error;
      }
      const zip = await JSZip.loadAsync(bytes);
      const payload = Object.values(zip.files).find((file) => file.name.startsWith(`artifact-${fx.artifact.id}-`));
      assert.ok(payload);
      assert.deepEqual(Buffer.from(await payload.async("uint8array")), fx.bytes);
      assert.equal((await bounded(route, "positive route")).status, 200);
      assert.equal(await bounded(current.exit, "positive worker exit"), 0);
    } else {
      client!.destroy();
      await bounded(aborted, "socket abort propagation");
      const result = await bounded(route, "cancelled route");
      assert.equal(result.status, 499);
      assert.equal((await result.json()).error, "client_disconnect");
      assert.equal(await bounded(current.exit, "cancelled worker exit"), 1, "the interrupted worker must actually terminate");
      assert.ok(current.terminateCalls > 0, "the production abort path must terminate the worker");
      assert.deepEqual(current.errors, [], "the observation barrier must not fail on its own");
      activeBlock = "none";
      const recovered = await bounded(GET(new Request(`http://localhost/api/agent-runs/${fx.run.id}/artifacts/archive?ids=${fx.artifact.id}`, { headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(fx.token)}` } }), { params: Promise.resolve({ id: fx.run.id }) }), "slot recovery");
      assert.equal(recovered.status, 200);
    }
    await rm(join(artifactRoot, fx.run.id, fx.artifact.sha256), { force: true });
  } finally {
    workerCreated = undefined;
    client?.destroy();
    server.closeAllConnections();
    const cleanup = await Promise.allSettled([
      ...[...workers].map((worker) => bounded(worker.terminate(), "worker termination")),
      ...(task ? [bounded(task, "handler cleanup")] : []),
      bounded(new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())), "server cleanup"),
    ]);
    const failures = cleanup.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failures.length) throw new AggregateError(failures.map((failure) => failure.reason), "HTTP archive cleanup failed");
  }
}

describe("active archive work over real TCP", () => {
  it("positive control observes both real stages and returns a valid ZIP", { timeout: 45_000 }, () => exercise("none"));
  it("terminates the real worker after compression has produced an intermediate chunk", { timeout: 45_000 }, () => exercise("compression"));
  it("terminates the real worker after entry decompression has begun", { timeout: 45_000 }, () => exercise("extraction"));
});
