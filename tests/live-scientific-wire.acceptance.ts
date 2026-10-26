/** Opt-in Windows Node ↔ WSL Linux HTTP/vault contract test. No provider/model. */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import type { getApprovedRunStatus, executeApprovedPlan } from "../services/biomni-worker/adapter";
import type { StagedInputsSnapshot } from "../src/lib/agent/runtime/input-staging";

const optIn = process.env.BIOGENIUS_LIVE_SCIENTIFIC_WIRE_ACCEPTANCE === "1";
const sha = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const payload = Buffer.from("sample\tcount\nSRR000001\t17\n", "utf8");
const syntheticToken = `synthetic-test-token-${randomUUID()}-not-a-credential`;
const outputBytes = Buffer.from(JSON.stringify({ custody: "verified", inputSha256: sha(payload) }).replaceAll(",", ", ").replaceAll(":", ": ") + "\n");

function linuxPath(windowsPath: string): string {
  const absolute = resolve(windowsPath);
  if (!/^[A-Za-z]:\\/.test(absolute)) throw new Error("WSL test requires a drive-letter workspace path");
  return `/mnt/${absolute[0].toLowerCase()}${absolute.slice(2).replaceAll("\\", "/")}`;
}

function waitForLine(child: ChildProcess): Promise<string> {
  return new Promise((resolveLine, reject) => {
    let buffer = "";
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const index = buffer.indexOf("\n");
      if (index >= 0) { child.stdout?.off("data", onData); resolveLine(buffer.slice(0, index)); }
    };
    child.stdout?.on("data", onData);
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`WSL fixture exited before ready (${code})`)));
    setTimeout(() => reject(new Error("WSL fixture startup timed out")), 15_000).unref();
  });
}

test("LIVE: Node adapter ↔ WSL Python RPC input receipts, replay, and artifact bytes", { skip: !optIn, timeout: 60_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "scientific-wire-acceptance-"));
  const originalCwd = process.cwd();
  let fixture: ChildProcess | undefined;
  let endpoint = "";
  let prisma: typeof import("../src/lib/db").prisma | undefined;
  try {
    const dbFile = join(root, "metadata.db");
    process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
    const { DatabaseSync } = await import("node:sqlite");
    new DatabaseSync(dbFile).close();
    const prismaCli = resolve("node_modules/prisma/build/index.js");
    const { execFileSync } = await import("node:child_process");
    execFileSync(process.execPath, [prismaCli, "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
    ({ prisma } = await import("../src/lib/db"));
    const inputFile = join(root, "counts.tsv");
    await writeFile(inputFile, payload, { mode: 0o600 });
    const testFixturePath = linuxPath(join(process.cwd(), "tests", "fixtures", "scientific-rpc-wire-fixture.py"));
    fixture = spawn("wsl.exe", ["-d", "Ubuntu", "--", "env", `BIOGENIUS_TEST_RPC_TOKEN=${syntheticToken}`, "python3", testFixturePath], {
      stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    });
    let stderr = "";
    fixture.stderr?.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8").slice(-4000); });
    const ready = JSON.parse(await waitForLine(fixture)) as { port: number };
    assert.ok(Number.isInteger(ready.port) && ready.port > 0 && ready.port < 65536);
    endpoint = `http://127.0.0.1:${ready.port}`;

    process.env.BIOGENIUS_A1_WORKER_URL = endpoint;
    process.env.BIOGENIUS_A1_WORKER_TOKEN = syntheticToken;
    process.env.BIOGENIUS_A1_DATA_POLICY = "sealed-inputs-artifacts-v1";
    process.env.BIOGENIUS_ARTIFACT_ROOT = join(root, "local-artifacts");
    const runId = randomUUID();
    const userId = `fixture-owner-${randomUUID()}`;
    const projectId = `fixture-project-${randomUUID()}`;
    const fileId = `fixture-file-${randomUUID()}`;
    const inputHash = "a".repeat(64);
    const blobRoot = join(root, "blobs");
    const relativePath = `${userId}/${projectId}/in/counts.tsv`;
    const source = join(blobRoot, relativePath);
    await mkdir(dirname(source), { recursive: true });
    await writeFile(source, payload, { mode: 0o600 });

    const user = await prisma!.user.create({ data: { id: userId, phone: userId, nickname: "wire fixture", orgName: "test" } });
    const project = await prisma!.project.create({ data: { id: projectId, userId: user.id, name: "wire fixture" } });
    await prisma!.projectFile.create({ data: { id: fileId, projectId: project.id, kind: "input", name: "counts.tsv",
      relPath: relativePath, size: BigInt(payload.length), sha256: sha(payload) } });
    const { stageApprovedInputs } = await import("../src/lib/agent/runtime/input-staging");
    const snapshot = (await stageApprovedInputs({ runId, ownerId: userId, projectId, inputHash, revision: 1,
      params: { inputFileIds: [fileId] }, blobsRoot: blobRoot })).snapshot;
    let dispatchDigest = "";
    const input = {
      runId, inputHash, revision: 1, budget: { cpuSeconds: 10, memoryMb: 256, maxToolCalls: 1 },
      userId, projectId, signal: new AbortController().signal,
      plan: { planId: "fixture-plan", pipelineId: "biogenius-v1", params: { execution: "a1", inputFileIds: [fileId], outputFiles: ["result.json"] } },
      stagedInputs: snapshot, onEvent: async (event: string, details: unknown) => {
        if (event === "scientific_remote_dispatch" && details && typeof details === "object") {
          dispatchDigest = String((details as Record<string, unknown>).requestDigest ?? "");
        }
      },
    };
    const { getApprovedRunStatus, executeApprovedPlan } = await import("../services/biomni-worker/adapter");
    process.chdir(root);
    const first = await executeApprovedPlan(input);
    assert.equal(first.text, "synthetic custody fixture");
    assert.equal(first.artifacts?.length, 1);
    assert.equal(first.artifacts?.[0].sha256, sha(outputBytes));
    assert.equal(first.artifacts?.[0].name, "result.json");
    assert.match(first.artifacts![0].uri, new RegExp(`^biogenius-artifact://sha256/${sha(outputBytes)}$`));
    assert.notEqual(sha(outputBytes), "");
    assert.ok(dispatchDigest.length === 64);
    const localArtifact = join(root, "local-artifacts", runId, sha(outputBytes));
    assert.deepEqual(await readFile(localArtifact), outputBytes);

    // A second call sends the same idempotency key and exercises the durable
    // server response cache. The synthetic executor's call count must stay 1.
    const second = await executeApprovedPlan(input);
    assert.equal(second.text, first.text);
    assert.equal(second.artifacts?.[0].sha256, first.artifacts?.[0].sha256);
    const fixtureStats = await (await fetch(`${endpoint}/__fixture_count`)).json() as { executorCalls: number };
    assert.equal(fixtureStats.executorCalls, 1, "durable idempotency replay must not re-run the executor");
    const remote = await getApprovedRunStatus({ runId, revision: 1 });
    assert.equal(remote?.status, "completed");
    assert.equal(remote?.requestDigest, dispatchDigest);
    assert.equal(fixture.exitCode, null, stderr);
  } finally {
    if (fixture?.exitCode === null && endpoint) {
      await fetch(`${endpoint}/__fixture_shutdown`, { method: "POST" }).catch(() => undefined);
      await Promise.race([new Promise<void>((resolveExit) => fixture?.once("exit", () => resolveExit())), delay(3_000)]);
    }
    if (fixture?.exitCode === null) fixture.kill();
    process.chdir(originalCwd);
    await prisma?.$disconnect();
    await rm(root, { recursive: true, force: true });
    delete process.env.BIOGENIUS_A1_WORKER_URL;
    delete process.env.BIOGENIUS_A1_WORKER_TOKEN;
    delete process.env.BIOGENIUS_A1_DATA_POLICY;
    delete process.env.BIOGENIUS_ARTIFACT_ROOT;
  }
});
