import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { after, before, test } from "node:test";
import type { RunSpec } from "../src/lib/agent/runtime/run-spec";

// Keep every writable fixture inside this test-owned root. Set DATABASE_URL
// before dynamically importing Prisma, app DB helpers, the route, or worker.
const fixtureRoot = mkdtempSync(join(tmpdir(), "agent-reference-approval-"));
const dbFile = join(fixtureRoot, "runtime.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const registryRoot = join(fixtureRoot, "registry");
const sentinelDb = join(fixtureRoot, "inherited-sentinel.db");
const sentinelBytes = Buffer.from("must remain unchanged; not a Prisma database\n", "utf8");
const sentinelHash = createHash("sha256").update(sentinelBytes).digest("hex");
process.env.DATABASE_URL = dbUrl;
process.env.BIOMNI_REFERENCE_REGISTRY_ROOT = registryRoot;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.SESSION_SECRET = "agent-reference-approval-local-test-secret";
process.env.BIOGENIUS_A1_WORKER_URL = "http://127.0.0.1:8765";
process.env.BIOGENIUS_A1_WORKER_TOKEN = "local-test-token-not-a-credential-0001";

const REF_BYTES = Buffer.from("synthetic reference index fixture\n", "utf8");
const budget = { cpuSeconds: 30, memoryMb: 512, maxToolCalls: 12, maxCostFen: 1_000_000 };
const runtimeBudget = { cpuSeconds: budget.cpuSeconds, memoryMb: budget.memoryMb, maxToolCalls: budget.maxToolCalls };

let prisma: typeof import("../src/lib/db").prisma;
let auth: typeof import("../src/lib/auth");
let hashRunSpecRecords: typeof import("../src/lib/agent/runtime/run-spec").hashRunSpecRecords;
let POST: typeof import("../src/app/api/agent-runs/[id]/plans/[revision]/approve/route").POST;
let workOneAgentRun: typeof import("../services/biomni-worker/worker").workOneAgentRun;

before(async () => {
  await writeFile(sentinelDb, sentinelBytes, { flag: "wx" });
  await mkdir(registryRoot, { recursive: true });
  const raw = new DatabaseSync(dbFile);
  raw.close();

  // Use only the already-installed Prisma CLI against the fresh file-backed
  // fixture. No npx, reset, accept-data-loss flag, or inherited database URL.
  const prismaCli = resolve("node_modules/prisma/build/index.js");
  assert.ok(existsSync(prismaCli), "installed Prisma CLI must already be present");
  execFileSync(process.execPath, [prismaCli, "db", "push", "--skip-generate"], {
    cwd: process.cwd(), env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  auth = await import("../src/lib/auth");
  ({ hashRunSpecRecords } = await import("../src/lib/agent/runtime/run-spec"));
  ({ POST } = await import("../src/app/api/agent-runs/[id]/plans/[revision]/approve/route"));
  ({ workOneAgentRun } = await import("../services/biomni-worker/worker"));
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  if (existsSync(sentinelDb)) {
    assert.equal(createHash("sha256").update(readFileSync(sentinelDb)).digest("hex"), sentinelHash, "unrelated sentinel DB must remain byte-for-byte unchanged");
  }
  await rm(fixtureRoot, { recursive: true, force: true });
});

async function writeReferenceFixture(userId: string, projectId: string) {
  const versionRoot = join(registryRoot, "star", "test-v1");
  await mkdir(join(versionRoot, "index"), { recursive: true });
  await writeFile(join(versionRoot, "index", "part.bin"), REF_BYTES);
  const manifest = {
    schemaVersion: 1,
    resourceId: "star",
    version: "test-v1",
    source: { name: "synthetic fixture", version: "1", uri: null, license: "local-test" },
    species: "human",
    assembly: "GRCh38",
    annotationRelease: null,
    index: { name: "STAR", version: "2.7.11b", builder: "STAR", parameters: {} },
    compatibleTools: [],
    files: [{ path: "index/part.bin", bytes: REF_BYTES.length, sha256: createHash("sha256").update(REF_BYTES).digest("hex") }],
    runtime: { accelerator: "cpu", minimumMemoryBytes: 1, minimumDiskBytes: 1 },
    license: { status: "approved", terms: "synthetic test fixture" },
    ownerScope: { kind: "project", projectId, ownerId: userId },
    validation: { state: "available", checksumsVerifiedAt: "2026-10-24T00:00:00.000Z", toolValidatedAt: "2026-10-24T00:00:01.000Z", gpuValidatedAt: null, evidence: "synthetic local fixture" },
  };
  const raw = Buffer.from(JSON.stringify(manifest), "utf8");
  await writeFile(join(versionRoot, "manifest.json"), raw);
  return {
    resourceId: "star",
    version: "test-v1",
    manifestSha256: createHash("sha256").update(raw).digest("hex"),
  };
}

async function createOwner(label: string) {
  const suffix = randomUUID();
  const userId = `${label}-${suffix}`;
  const projectId = `${label}-project-${suffix}`;
  await prisma.user.create({
    data: {
      id: userId, nickname: label, orgName: "local test", phone: `136${suffix.replaceAll("-", "").slice(0, 8)}`,
      wallet: { create: { availableFen: 1_000_000, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { id: projectId, userId, name: label } });
  const token = await auth.createUserSession(userId);
  return { userId, project, token };
}

function approvalRequest(token: string, inputHash: string) {
  return new Request("http://localhost/agent-reference-test", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ inputHash, budget, acknowledgedWarnings: [] }),
  });
}

test("real approve POST refuses valid non-empty references before freezing or queueing", async () => {
  let outboundRequests = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    outboundRequests += 1;
    throw new Error("external network is disabled in this test");
  }) as typeof fetch;
  try {
    const { userId, project, token } = await createOwner("reference-approve");
    const referenceBinding = await writeReferenceFixture(userId, project.id);
    const params = { referenceBindings: [referenceBinding] };
    // The plan layer is retired (S4): RunSpec is sealed in AgentPlanRevision.planJson.
    const plan = { id: `rs_${randomUUID().replaceAll("-", "")}`, userId, projectId: project.id, pipelineId: "biogenius-v1", paramsJson: JSON.stringify(params), cpus: 1, memMb: 512, timeSec: 30, sampleCount: 1 };
    const spec: RunSpec = { specId: plan.id, projectId: plan.projectId, pipelineId: plan.pipelineId, params, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount };
    const inputHash = hashRunSpecRecords(spec, []);
    const run = await prisma.agentRun.create({ data: {
      userId, projectId: project.id, status: "waiting_for_approval",
      engineVersion: "biogenius-biomni-runtime-v1", idempotencyKey: `ref-approve-${randomUUID()}`,
      inputHash, budgetJson: JSON.stringify({ maxCostFen: budget.maxCostFen }),
    } });
    await prisma.agentPlanRevision.create({ data: {
      runId: run.id, revision: 1, status: "awaiting_approval", inputHash,
      planJson: JSON.stringify({ specId: plan.id, pipelineId: plan.pipelineId, params, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount }),
      budgetJson: JSON.stringify(budget),
    } });

    const response = await POST(approvalRequest(token, inputHash), { params: Promise.resolve({ id: run.id, revision: "1" }) });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: "reference_mount_adapter_unavailable" });
    const afterRun = await prisma.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.equal(afterRun.status, "waiting_for_approval");
    assert.equal(afterRun.billingJobId, null);
    assert.equal(await prisma.agentPlanRevision.count({ where: { runId: run.id, status: "approved" } }), 0);
    assert.equal(await prisma.agentRunEvent.count({ where: { runId: run.id } }), 0);
    assert.equal(await prisma.job.count({ where: { id: `ar_${run.id}` } }), 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
    assert.equal(wallet.frozenFen, 0);
    assert.equal(wallet.availableFen, 1_000_000);
    assert.equal(outboundRequests, 0, "approval refusal must not issue external requests");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("real worker rejects forged approval evidence before calling its execution adapter", async () => {
  const { userId, project } = await createOwner("reference-worker");
  const referenceBinding = await writeReferenceFixture(userId, project.id);
  const params = { referenceBindings: [referenceBinding] };
  // The plan layer is retired (S4): RunSpec is sealed in AgentPlanRevision.planJson.
  const plan = { id: `rs_${randomUUID().replaceAll("-", "")}`, userId, projectId: project.id, pipelineId: "biogenius-v1", paramsJson: JSON.stringify(params), cpus: 1, memMb: 512, timeSec: 30, sampleCount: 1 };
  const spec: RunSpec = { specId: plan.id, projectId: plan.projectId, pipelineId: plan.pipelineId, params, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount };
  const inputHash = hashRunSpecRecords(spec, []);
  const runId = randomUUID();
  const requestPlan = { specId: plan.id, pipelineId: plan.pipelineId, params, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount };
  const revision = await prisma.agentPlanRevision.create({ data: {
    runId, revision: 1, status: "approved", inputHash, approvedByUserId: userId,
    planJson: JSON.stringify(requestPlan), budgetJson: JSON.stringify(runtimeBudget),
  } });
  const run = await prisma.agentRun.create({ data: {
    id: runId, userId, projectId: project.id, status: "queued",
    engineVersion: "biogenius-biomni-runtime-v1", idempotencyKey: `ref-worker-${runId}`,
    inputHash, approvedPlanRevisionId: revision.id, budgetJson: JSON.stringify({ maxCostFen: budget.maxCostFen }),
  } });
  const forgedSnapshot = {
    schema: 1, runId, ownerId: userId, projectId: project.id, inputHash, revision: 1,
    mounts: [{
      resourceId: "star", version: "test-v1", manifestSha256: referenceBinding.manifestSha256,
      containerAlias: "/mnt/biomni-refs/star/test-v1", readOnly: true, isolation: "verified_readonly_consumer",
    }],
  };
  await prisma.agentRunEvent.create({ data: {
    id: randomUUID(), runId, seq: 1, type: "approval_evidence",
    payloadJson: JSON.stringify({ revision: 1, inputHash, approvedByUserId: userId, referenceMounts: forgedSnapshot }),
  } });

  let adapterCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("worker must reject before any network request"); }) as typeof fetch;
  try {
    assert.equal(await workOneAgentRun(async () => {
      adapterCalls += 1;
      return { text: "must never execute" };
    }), true, "worker claims and records the invalid queued run");
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(adapterCalls, 0);
  const afterRun = await prisma.agentRun.findUniqueOrThrow({ where: { id: run.id } });
  assert.equal(afterRun.status, "failed");
  assert.match(afterRun.errorCode ?? "", /approval evidence carries no reference-mount snapshot/);
  assert.equal(await prisma.agentToolInvocation.count({ where: { runId } }), 0);
  assert.equal(await prisma.agentRunEvent.count({ where: { runId, type: "worker_observation" } }), 0);
  const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  assert.equal(wallet.frozenFen, 0);
  assert.equal(wallet.availableFen, 1_000_000);
  assert.equal(await prisma.job.count({ where: { id: `ar_${runId}` } }), 0);
});
