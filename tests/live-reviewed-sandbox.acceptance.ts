// OPT-IN live endpoint acceptance. No HTTP/model mocks; private test database only.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";

const testRoot = mkdtempSync(join(tmpdir(), "biogenius-reviewed-e2e-"));
const dbFile = join(testRoot, "runtime.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const originalFasta = ">reviewed-sites\nAAAAGAATTCAAAAGGATCCAAAA\n";
const prismaEngines = resolve("node_modules/@prisma/engines");
const previousEnv = {
  databaseUrl: process.env.DATABASE_URL,
  python: process.env.BIOGENIUS_BIOMNI_TOOL_PYTHON,
  artifactRoot: process.env.BIOGENIUS_ARTIFACT_ROOT,
  schemaEngine: process.env.PRISMA_SCHEMA_ENGINE_BINARY,
  queryEngine: process.env.PRISMA_QUERY_ENGINE_LIBRARY,
};
process.env.DATABASE_URL = dbUrl;
if (process.env.BIOGENIUS_LIVE_SANDBOX_ACCEPTANCE !== "1" || process.env.BIOGENIUS_A1_WORKER_URL !== "http://127.0.0.1:18794" || !process.env.BIOGENIUS_ACCEPTANCE_TOKEN_FILE) throw new Error("explicit_private_live_acceptance_required");
process.env.BIOGENIUS_A1_WORKER_TOKEN = readFileSync(process.env.BIOGENIUS_ACCEPTANCE_TOKEN_FILE, "utf8").trim();
process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = "bwrap-cgroup-v2-deny-v1";
delete process.env.BIOGENIUS_BIOMNI_TOOL_PYTHON;
process.env.BIOGENIUS_ARTIFACT_ROOT = join(testRoot, "artifacts");
if (process.platform === "win32") {
  process.env.PRISMA_SCHEMA_ENGINE_BINARY ||= join(prismaEngines, "schema-engine-windows.exe");
  process.env.PRISMA_QUERY_ENGINE_LIBRARY ||= join(prismaEngines, "query_engine-windows.dll.node");
}

let disconnectDb: (() => Promise<void>) | undefined;
let uploadedFileId: string | undefined;
let uploadedUserId: string | undefined;
let uploadedProjectId: string | undefined;
let userToken: string | undefined;

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();

  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });
});

after(async () => {
  if (uploadedFileId && uploadedUserId) {
    const { deleteProjectFile } = await import("../src/lib/uploads/session");
    await deleteProjectFile({ userId: uploadedUserId, fileId: uploadedFileId }).catch(() => undefined);
  }
  await disconnectDb?.().catch(() => undefined);
  const fs = await import("node:fs/promises");
  await fs.rm(testRoot, { recursive: true, force: true });
  await fs.rm(dbFile, { force: true });
  await fs.rm(`${dbFile}-journal`, { force: true });
  restoreEnv("DATABASE_URL", previousEnv.databaseUrl);
  restoreEnv("BIOGENIUS_BIOMNI_TOOL_PYTHON", previousEnv.python);
  restoreEnv("BIOGENIUS_ARTIFACT_ROOT", previousEnv.artifactRoot);
  restoreEnv("PRISMA_SCHEMA_ENGINE_BINARY", previousEnv.schemaEngine);
  restoreEnv("PRISMA_QUERY_ENGINE_LIBRARY", previousEnv.queryEngine);
});

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

test("LIVE: authenticated upload through approval, remote Linux sandbox, settlement and artifact download", async () => {
  const [{ prisma }, { createUserSession }, { POST: uploadFiles }, { POST: createPlan }, { POST: lockPlan }, { POST: createRun }, { POST: approvePlan }, { runAgentWorker }, { GET: downloadArtifact }] = await Promise.all([
    import("../src/lib/db"),
    import("../src/lib/auth"),
    import("../src/app/api/files/route"),
    import("../src/app/api/plans/route"),
    import("../src/app/api/plans/[id]/lock/route"),
    import("../src/app/api/agent-runs/route"),
    import("../src/app/api/agent-runs/[id]/plans/[revision]/approve/route"),
    import("../services/biomni-worker/worker"),
    import("../src/app/api/agent-runs/[id]/artifacts/[artifactId]/route"),
  ]);
  disconnectDb = () => prisma.$disconnect();

  const userId = `reviewed-e2e-${process.pid}`;
  uploadedUserId = userId;
  const user = await prisma.user.create({
    data: {
      id: userId,
      nickname: "reviewed e2e",
      orgName: "test",
      phone: `139${String(process.pid).padStart(8, "0").slice(-8)}21`,
      wallet: { create: { availableFen: 100_000, frozenFen: 0 } },
    },
  });
  const token = await createUserSession(user.id);
  userToken = token;

  const form = new FormData();
  form.append("file", new File([originalFasta], "reviewed-sites.fa", { type: "text/plain" }));
  const upload = await uploadFiles(new Request("http://localhost/api/files", {
    method: "POST",
    headers: { "x-auth-token": token },
    body: form,
  }));
  assert.equal(upload.status, 200, await upload.clone().text());
  const uploadBody = await upload.json() as { file: { id: string; projectId: string } };
  uploadedFileId = uploadBody.file.id;
  assert.ok(uploadBody.file.id);

  const projectId = uploadBody.file.projectId;
  uploadedProjectId = projectId;
  const planResponse = await createPlan(new Request("http://localhost/api/plans", {
    method: "POST",
    headers: { "x-auth-token": token, "content-type": "application/json" },
    body: JSON.stringify({
      pipelineId: "biogenius-v1",
      sampleCount: 1,
      cpus: 2,
      params: {
        execution: "reviewed-upstream-tool",
        reviewedTool: "find_restriction_sites",
        inputFileIds: [uploadBody.file.id],
        biomniArgs: { enzymes: ["EcoRI", "BamHI"], is_circular: false },
      },
    }),
  }));
  assert.equal(planResponse.status, 200, await planResponse.clone().text());
  const draft = await planResponse.json() as { plan: { id: string; status: string } };
  const lockResponse = await lockPlan(new Request(`http://localhost/api/plans/${draft.plan.id}/lock`, {
    method: "POST",
    headers: { "x-auth-token": token },
  }), { params: Promise.resolve({ id: draft.plan.id }) });
  assert.equal(lockResponse.status, 200, await lockResponse.clone().text());
  const plan = (await lockResponse.json() as { plan: { id: string; status: string } }).plan;
  assert.equal(plan.status, "locked");

  const created = await createRun(new Request("http://localhost/api/agent-runs", {
    method: "POST",
    headers: { "x-auth-token": token, "content-type": "application/json" },
    body: JSON.stringify({ projectId, planId: plan.id, idempotencyKey: `reviewed-e2e-${process.pid}-run` }),
  }));
  assert.equal(created.status, 201, await created.clone().text());
  const createdBody = await created.json() as {
    run: { id: string; inputHash: string; status: string };
    planRevision: { budget: { cpuSeconds: number; memoryMb: number; maxToolCalls: number; maxCostFen: number } };
  };
  assert.equal(createdBody.run.status, "waiting_for_approval");

  const approve = await approvePlan(new Request("http://localhost/approve", {
    method: "POST",
    headers: { "x-auth-token": token, "content-type": "application/json" },
    body: JSON.stringify({ inputHash: createdBody.run.inputHash, budget: createdBody.planRevision.budget }),
  }), { params: Promise.resolve({ id: createdBody.run.id, revision: "1" }) });
  assert.equal(approve.status, 200, await approve.clone().text());
  assert.equal(await runAgentWorker({ once: true }), true);

  const completed = await prisma.agentRun.findUniqueOrThrow({ where: { id: createdBody.run.id } });
  assert.equal(completed.status, "completed");
  assert.ok(completed.billingJobId);
  assert.ok(completed.billingSettledAt);

  const manifest = await prisma.agentArtifact.findFirstOrThrow({ where: { runId: completed.id, name: "restriction-sites.json" } });
  const noSession = await downloadArtifact(new Request(`http://localhost/api/agent-runs/${completed.id}/artifacts/${manifest.id}`), {
    params: Promise.resolve({ id: completed.id, artifactId: manifest.id }),
  });
  assert.equal(noSession.status, 401);

  const downloaded = await downloadArtifact(new Request(`http://localhost/api/agent-runs/${completed.id}/artifacts/${manifest.id}`, {
    headers: { "x-auth-token": token },
  }), { params: Promise.resolve({ id: completed.id, artifactId: manifest.id }) });
  assert.equal(downloaded.status, 200);
  const artifact = await downloaded.json() as {
    tool: string;
    result: { sequence_info: { length: number; is_circular: boolean }; restriction_sites: Record<string, { sites: number[] }> };
    provenance: { source: string; biopythonVersion: string; execution: string };
    input: { fileId: string; sha256: string };
  };
  assert.equal(artifact.tool, "find_restriction_sites");
  assert.deepEqual(artifact.result.sequence_info, { length: 24, is_circular: false });
  assert.deepEqual(artifact.result.restriction_sites.EcoRI.sites, [6]);
  assert.deepEqual(artifact.result.restriction_sites.BamHI.sites, [16]);
  assert.equal(artifact.provenance.source, "upstream/biomni/biomni/tool/molecular_biology.py");
  assert.equal(artifact.provenance.biopythonVersion, "1.88");
  assert.equal(artifact.provenance.execution, "reviewed-upstream-function-child");
  assert.equal(artifact.input.fileId, uploadedFileId);
  assert.equal(artifact.input.sha256, (await prisma.projectFile.findUniqueOrThrow({ where: { id: uploadedFileId } })).sha256);

  const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: completed.billingJobId } });
  assert.equal(bill.status, "settled");
  const ledger = await prisma.walletLedger.findMany({ where: { billId: bill.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(ledger.map((entry) => entry.kind).sort(), ["freeze", "settle"]);
  assert.equal((await prisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } })), 1);
  const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  assert.equal(wallet.frozenFen, 0);
});
