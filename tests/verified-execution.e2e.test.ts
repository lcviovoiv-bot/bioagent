import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { promisify } from "node:util";
import { assertNoPlanLayer } from "./support/plan-layer";

const testRoot = mkdtempSync(join(tmpdir(), "biomni-reviewed-e2e-"));
const dbFile = join(testRoot, "runtime.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const originalFasta = ">reviewed-sites\nAAAAGAATTCAAAAGGATCCAAAA\n";
const repoRoot = process.cwd();
const prismaEngines = resolve("node_modules/@prisma/engines");
const previousEnv = {
  databaseUrl: process.env.DATABASE_URL,
  python: process.env.BIOMNI_BIOMNI_TOOL_PYTHON,
  artifactRoot: process.env.BIOMNI_ARTIFACT_ROOT,
  schemaEngine: process.env.PRISMA_SCHEMA_ENGINE_BINARY,
  queryEngine: process.env.PRISMA_QUERY_ENGINE_LIBRARY,
  policy: process.env.BIOMNI_REVIEWED_SANDBOX_POLICY,
  workerUrl: process.env.BIOMNI_A1_WORKER_URL,
  workerToken: process.env.BIOMNI_A1_WORKER_TOKEN,
  nodeEnv: process.env.NODE_ENV,
  testMode: process.env.BIOMNI_TEST_MODE,
  fundingEpochFixture: process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE,
};
// The funding gate and the canonical runtime schema are read while the create
// route runs, so both have to be in place before any `src/` module is imported.
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// This suite asserts the frozen gate's contract at financial close (the bill
// stays running and the freeze is retained), so pin the gate here instead of
// inheriting whatever the runner happens to export.
process.env.BIOMNI_A1_GATE = "frozen";
process.env.DATABASE_URL = dbUrl;
// CI names the interpreter that carries `requirements-reviewed.txt`. When the
// variable is absent we fall back to the ambient `python`, which on a developer
// box has no Biopython — see `toolchainSkip` below for why that is a skip and
// not a pass.
const toolchainPinned = Boolean(process.env.BIOMNI_BIOMNI_TOOL_PYTHON);
process.env.BIOMNI_BIOMNI_TOOL_PYTHON ||= "python";
process.env.BIOMNI_ARTIFACT_ROOT = join(testRoot, "artifacts");
if (process.platform === "win32") {
  process.env.PRISMA_SCHEMA_ENGINE_BINARY ||= join(prismaEngines, "schema-engine-windows.exe");
  process.env.PRISMA_QUERY_ENGINE_LIBRARY ||= join(prismaEngines, "query_engine-windows.dll.node");
}

let disconnectDb: (() => Promise<void>) | undefined;
// Set only when the reviewed interpreter is a local fallback that cannot import
// the reviewed dependencies. CI always pins the variable, so a broken CI image
// still fails loudly instead of skipping.
let toolchainSkip: string | null = null;
let uploadedFileId: string | undefined;
let uploadedUserId: string | undefined;
let uploadedProjectId: string | undefined;
let userToken: string | undefined;
let fixtureServer: ReturnType<typeof createServer> | undefined;
let fixtureExecutions = 0;
const fixtureToken = "synthetic-reviewed-protocol-token-0001";
const fixturePython = process.env.BIOMNI_BIOMNI_TOOL_PYTHON;
const fixturePythonEnv = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  // setup-python's Linux interpreter is linked against its own libpython.
  // Keep only that interpreter's library directory in the fixture allowlist.
  LD_LIBRARY_PATH: process.platform === "linux" && process.env.pythonLocation
    ? join(process.env.pythonLocation, "lib")
    : undefined,
};

before(async () => {
  // Diagnose an unavailable interpreter or dependency before the simulated
  // remote HTTP boundary collapses child-process failures into a 502.
  try {
    execFileSync(fixturePython, ["-I", "-B", "-c", "import Bio, numpy"], {
      env: fixturePythonEnv, stdio: "pipe", timeout: 10_000, windowsHide: true,
    });
  } catch (error) {
    if (toolchainPinned) throw error;
    // Keep going: the schema/DB fixture below is Python-free, and the Go-only
    // cases still have to run. Only the three reviewed-code cases skip.
    toolchainSkip = "reviewed toolchain (Bio, numpy) is absent from the ambient python; set BIOMNI_BIOMNI_TOOL_PYTHON (covered by CI)";
  }
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();

  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });
  // `db push` cannot express the canonical CHECK constraints/triggers the
  // runtime readiness checks compare against `sqlite_master`; re-exec the
  // reviewed DDL before any data exists (same contract as agent-runtime.test.ts).
  const migrated = new sqlite.DatabaseSync(dbFile);
  try {
    const { installCanonicalRuntimeSchema } = await import("./fixtures/runtime-schema-setup");
    installCanonicalRuntimeSchema(migrated);
  } finally {
    migrated.close();
  }
  const [{ setFundingFixtureResolverForTests }, { runtimeFixtureVerifier }] = await Promise.all([
    import("../src/lib/agent/runtime/runtime-funding-context"),
    import("./fixtures/runtime-schema-setup"),
  ]);
  setFundingFixtureResolverForTests(async identity => ({ epochId: `fixture-${identity.userId}`, options: { testOnlyVerifier: runtimeFixtureVerifier } }));
  // Simulate only the remote OS boundary. The authenticated HTTP transport,
  // worker, fixed upstream Python function, provenance and artifact bytes are
  // real. This fixture is NOT evidence of cgroup/bwrap isolation or full A1.
  fixtureServer = createServer(async (req, res) => {
    const reply = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (req.method !== "POST" || req.url !== "/v1/approved-runs/execute") return reply(404, { error: "fixture_route_not_found" });
    if (req.headers.authorization !== `Bearer ${fixtureToken}`) return reply(401, { error: "unauthorized" });
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        if (size > 1_100_000) return reply(413, { error: "request_too_large" });
        chunks.push(bytes);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const params = body.plan?.params;
      if (params?.execution !== "reviewed-upstream-tool" || params.reviewedTool !== "find_restriction_sites") {
        return reply(422, { error: "fixture_fixed_tool_required" });
      }
      fixtureExecutions++;
      const execution = promisify(execFile)(fixturePython,
        ["-I", "-B", resolve(repoRoot, "services/biomni-worker/reviewed_tool.py")], {
          timeout: 30_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
          env: fixturePythonEnv,
          encoding: "utf8",
        });
      execution.child.stdin?.end(JSON.stringify({ tool: params.reviewedTool, args: params.biomniArgs }));
      const { stdout } = await execution;
      reply(200, { status: "completed", text: stdout, artifacts: [] });
    } catch { reply(502, { error: "fixture_fixed_tool_failed" }); }
  });
  fixtureServer.listen(0, "127.0.0.1");
  await once(fixtureServer, "listening");
  const address = fixtureServer.address();
  assert.ok(address && typeof address === "object");
  process.env.BIOMNI_REVIEWED_SANDBOX_POLICY = "bwrap-cgroup-v2-deny-v1";
  process.env.BIOMNI_A1_WORKER_URL = `http://127.0.0.1:${address.port}`;
  process.env.BIOMNI_A1_WORKER_TOKEN = fixtureToken;
});

after(async () => {
  if (fixtureServer) {
    fixtureServer.closeAllConnections();
    await new Promise<void>((done) => fixtureServer!.close(() => done()));
  }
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
  restoreEnv("BIOMNI_BIOMNI_TOOL_PYTHON", previousEnv.python);
  restoreEnv("BIOMNI_ARTIFACT_ROOT", previousEnv.artifactRoot);
  restoreEnv("PRISMA_SCHEMA_ENGINE_BINARY", previousEnv.schemaEngine);
  restoreEnv("PRISMA_QUERY_ENGINE_LIBRARY", previousEnv.queryEngine);
  restoreEnv("BIOMNI_REVIEWED_SANDBOX_POLICY", previousEnv.policy);
  restoreEnv("BIOMNI_A1_WORKER_URL", previousEnv.workerUrl);
  restoreEnv("BIOMNI_A1_WORKER_TOKEN", previousEnv.workerToken);
  // Reset while the fixture gate is still on: the setter refuses otherwise.
  const { setFundingFixtureResolverForTests } = await import("../src/lib/agent/runtime/runtime-funding-context");
  setFundingFixtureResolverForTests(undefined);
  restoreEnv("NODE_ENV", previousEnv.nodeEnv);
  restoreEnv("BIOMNI_TEST_MODE", previousEnv.testMode);
  restoreEnv("BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE", previousEnv.fundingEpochFixture);
});

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

test("local staged inputs stay refused even when a fixed Python interpreter is configured", async (t) => {
  if (toolchainSkip) return t.skip(toolchainSkip);
  const { executeApprovedPlan } = await import("../services/biomni-worker/adapter");
  const policy = process.env.BIOMNI_REVIEWED_SANDBOX_POLICY;
  delete process.env.BIOMNI_REVIEWED_SANDBOX_POLICY;
  const before = fixtureExecutions;
  try {
    await assert.rejects(executeApprovedPlan({
      runId: "local-staging-refusal", revision: 1, inputHash: "a".repeat(64),
      budget: { cpuSeconds: 30, memoryMb: 512, maxToolCalls: 1 },
      userId: "owner", projectId: "project", signal: new AbortController().signal,
      onEvent: async () => undefined,
      plan: { params: { execution: "reviewed-upstream-tool", reviewedTool: "find_restriction_sites" } },
      stagedInputs: { schema: 1, runId: "local-staging-refusal", revision: 1,
        inputHash: "a".repeat(64), ownerId: "owner", projectId: "project",
        inputs: [{ fileId: "upload", name: "input.fa", sha256: "b".repeat(64), sizeBytes: 10, isolation: "contract_only" }] },
    }), /staged_inputs_require_isolated_worker/);
    assert.equal(fixtureExecutions, before);
  } finally { restoreEnv("BIOMNI_REVIEWED_SANDBOX_POLICY", policy); }
});

test("authenticated FASTA approval runs real reviewed upstream code through simulated remote OS boundary, keeps the artifact downloadable and fails closed at financial close", async (t) => {
  if (toolchainSkip) return t.skip(toolchainSkip);
  const [{ prisma }, { createUserSession }, { POST: uploadFiles }, { createParkedRun: submitRun }, { approveAndDispatchRun: approvePlan }, { runAgentWorker }, { GET: downloadArtifact }] = await Promise.all([
    import("../src/lib/db"),
    import("../src/lib/auth"),
    import("../src/app/api/files/route"),
    import("./support/park-run"),
    import("../src/lib/agent/runtime/approve-and-dispatch"),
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
  // The create route binds a funding origin through a trigger that requires an
  // active epoch for this user+project. Synthetic, owned test DB only.
  const { insertRuntimeFundingEpoch } = await import("./fixtures/runtime-schema-setup");
  await insertRuntimeFundingEpoch(prisma, { userId, projectId });
  // One call seals the spec, prices it and writes revision 1: the run *is* the
  // proposal, so there is no draft plan and no lock step to walk through.
  const submitResponse = await submitRun(new Request("http://localhost/api/runs", {
    method: "POST",
    headers: { "x-auth-token": token, "content-type": "application/json" },
    body: JSON.stringify({
      pipelineId: "biomni-v1",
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
  assert.equal(submitResponse.status, 201, await submitResponse.clone().text());
  const createdBody = await submitResponse.json() as {
    run: { id: string; inputHash: string; status: string };
    planRevision: { budget: { cpuSeconds: number; memoryMb: number; maxToolCalls: number; maxCostFen: number } };
  };
  assert.equal(createdBody.run.status, "waiting_for_approval");
  assert.equal("planId" in createdBody.run, false, "a reviewed run never carries an AnalysisPlan");
  await assertNoPlanLayer(prisma);
  // The reviewed tool keeps its fixed envelope however wide the caller asks.
  const sealed = await prisma.agentPlanRevision.findFirstOrThrow({ where: { runId: createdBody.run.id, revision: 1 } });
  const sealedSnapshot = JSON.parse(sealed.planJson) as { cpus: number; memMb: number; timeSec: number };
  assert.equal(sealedSnapshot.cpus, 1); assert.equal(sealedSnapshot.memMb, 512); assert.equal(sealedSnapshot.timeSec, 30);

  const approve = await approvePlan(new Request("http://localhost/approve", {
    method: "POST",
    headers: { "x-auth-token": token, "content-type": "application/json" },
    body: JSON.stringify({ inputHash: createdBody.run.inputHash, budget: createdBody.planRevision.budget }),
  }), { params: Promise.resolve({ id: createdBody.run.id, revision: "1" }) });
  assert.equal(approve.status, 200, await approve.clone().text());
  assert.equal(await runAgentWorker({ once: true }), true);

  const completed = await prisma.agentRun.findUniqueOrThrow({ where: { id: createdBody.run.id } });
  assert.equal(completed.status, "completed", completed.errorCode ?? "missing execution result");
  assert.ok(completed.billingJobId);
  // The guarded close path needs a RuntimeBillingCloseEvidence row from the
  // trusted producer. That producer (FinancialCloseAuthorityReader / close
  // witnesses) is not composed in this component, so the worker fails closed:
  // the run is terminal, the bill stays running and the freeze is retained.
  assert.equal(completed.billingSettledAt, null);
  const pendingClose = await prisma.agentRunEvent.findFirst({ where: { runId: completed.id, type: "billing_close_pending" } });
  assert.ok(pendingClose, "terminal execution must record billing_close_pending");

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
  assert.equal(bill.status, "running");
  const ledger = await prisma.walletLedger.findMany({ where: { billId: bill.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(ledger.map((entry) => entry.kind).sort(), ["freeze"]);
  assert.equal((await prisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } })), 0);
  const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  assert.equal(wallet.frozenFen, bill.frozenFen);
  assert.ok(wallet.frozenFen > 0);
});

test("scientific warnings require acknowledgment, forced significance stays blocked, and changed uploads fail before completion", async (t) => {
  if (toolchainSkip) return t.skip(toolchainSkip);
  assert.ok(uploadedFileId && uploadedProjectId && uploadedUserId && userToken, "the successful upload test must seed shared fixtures first");
  const [{ prisma }, { createParkedRun: submitRun }, { approveAndDispatchRun: approvePlan }, { POST: cancelRun }, { runAgentWorker }] = await Promise.all([
    import("../src/lib/db"),
    import("./support/park-run"),
    import("../src/lib/agent/runtime/approve-and-dispatch"),
    import("../src/app/api/agent-runs/[id]/cancel/route"),
    import("../services/biomni-worker/worker"),
  ]);
  const userId = uploadedUserId;
  const projectId = uploadedProjectId;
  const token = userToken;
  const originalWallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  const commonDesign = {
    formula: "~ condition",
    samples: [
      { sampleId: "control-1", condition: "control" },
      { sampleId: "control-2", condition: "control" },
      { sampleId: "treated-1", condition: "treated" },
      { sampleId: "treated-2", condition: "treated" },
    ],
  };
  const baseParams = {
    execution: "reviewed-upstream-tool",
    reviewedTool: "find_restriction_sites",
    inputFileIds: [uploadedFileId],
    biomniArgs: { enzymes: ["EcoRI", "BamHI"], is_circular: false },
  };

  // Warnings travel with the submission now: the removed approve step was the
  // only place a caller could acknowledge them afterwards.
  async function submit(key: string, scientificDesign?: Record<string, unknown>, acknowledgedWarnings?: string[]) {
    return submitRun(new Request("http://localhost/api/runs", {
      method: "POST",
      headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({
        pipelineId: "biomni-v1", sampleCount: 1, cpus: 2, idempotencyKey: key,
        params: { ...baseParams, ...(scientificDesign ? { scientificDesign } : {}) },
        ...(acknowledgedWarnings ? { acknowledgedWarnings } : {}),
      }),
    }));
  }

  async function approve(run: { id: string; inputHash: string }, budget: Record<string, number>, acknowledgedWarnings?: string[]) {
    return approvePlan(new Request("http://localhost/approve", {
      method: "POST",
      headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ inputHash: run.inputHash, budget, ...(acknowledgedWarnings ? { acknowledgedWarnings } : {}) }),
    }), { params: Promise.resolve({ id: run.id, revision: "1" }) });
  }

  const warningKey = `reviewed-science-${process.pid}`;
  const unacknowledged = await submit(warningKey, commonDesign);
  assert.equal(unacknowledged.status, 409, await unacknowledged.clone().text());
  const refusal = await unacknowledged.json() as {
    error: string;
    scientificReview: { warnings: string[]; checks: Array<{ name: string; status: string }> };
  };
  assert.equal(refusal.error, "scientific_review_required");
  assert.ok(refusal.scientificReview.warnings.includes("thresholds_auditable"));
  assert.ok(refusal.scientificReview.warnings.includes("counts_absent"));
  // Refused before any write: a design nobody can dispatch must not leave a run
  // behind that no request can ever pick up.
  assert.equal(await prisma.agentRun.count({ where: { userId, idempotencyKey: warningKey } }), 0);
  const afterRefusal = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  assert.equal(afterRefusal.availableFen, originalWallet.availableFen);
  assert.equal(afterRefusal.frozenFen, originalWallet.frozenFen);

  const acknowledgedSubmission = await submit(warningKey, commonDesign, refusal.scientificReview.warnings);
  assert.equal(acknowledgedSubmission.status, 201, await acknowledgedSubmission.clone().text());
  const warningRun = await acknowledgedSubmission.json() as {
    run: { id: string; inputHash: string };
    planRevision: { budget: Record<string, number> };
  };
  const acknowledged = await approve(warningRun.run, warningRun.planRevision.budget, refusal.scientificReview.warnings);
  assert.equal(acknowledged.status, 200, await acknowledged.clone().text());
  const cancel = await cancelRun(new Request("http://localhost/cancel", {
    method: "POST",
    headers: { "x-auth-token": token },
  }), { params: Promise.resolve({ id: warningRun.run.id }) });
  assert.equal(cancel.status, 200, await cancel.clone().text());
  assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: warningRun.run.id } })).status, "cancelled");
  // A run cancelled before execution never reaches the trusted close path; the
  // never-started refund settles synchronously and releases this run's freeze.
  // The wallet still holds the completed run's freeze from the first test
  // (fail-closed close), so compare against the snapshot, not zero.
  assert.ok((await prisma.agentRun.findUniqueOrThrow({ where: { id: warningRun.run.id } })).billingSettledAt);
  assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId } })).frozenFen, originalWallet.frozenFen);

  const forcedKey = `reviewed-forced-${process.pid}`;
  const forcedDesign = { ...commonDesign, acceptanceCriteria: ["必须显著才通过"] };
  const forcedUnacknowledged = await submit(forcedKey, forcedDesign);
  assert.equal(forcedUnacknowledged.status, 409);
  const forcedRefusal = await forcedUnacknowledged.json() as {
    error: string;
    scientificReview: { warnings: string[]; checks: Array<{ name: string; status: string }> };
  };
  assert.ok(forcedRefusal.scientificReview.warnings.includes("acceptance_criteria_review"));
  assert.ok(forcedRefusal.scientificReview.checks.some((check) => check.name === "no_forced_significance" && check.status === "fail"));
  // Acknowledging a warning cannot buy past a hard failure: the same submission
  // with every warning acknowledged is still refused, before any write.
  const forcedAcknowledged = await submit(forcedKey, forcedDesign, forcedRefusal.scientificReview.warnings);
  assert.equal(forcedAcknowledged.status, 409);
  assert.match((await forcedAcknowledged.json() as { error: string }).error, /scientific_review_required/);
  assert.equal(await prisma.agentRun.count({ where: { userId, idempotencyKey: forcedKey } }), 0);
  const afterForced = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  assert.equal(afterForced.availableFen, originalWallet.availableFen);
  // The forced-significance refusal never funds, so the wallet is unchanged;
  // the completed run's fail-closed freeze is still held in `frozenFen`.
  assert.equal(afterForced.frozenFen, originalWallet.frozenFen);

  const tamperedSubmission = await submit(`reviewed-tamper-${process.pid}`);
  assert.equal(tamperedSubmission.status, 201, await tamperedSubmission.clone().text());
  const tamperedRun = await tamperedSubmission.json() as { run: { id: string; inputHash: string }; planRevision: { budget: Record<string, number> } };
  const approvedTamper = await approve(tamperedRun.run, tamperedRun.planRevision.budget);
  assert.equal(approvedTamper.status, 200, await approvedTamper.clone().text());
  const walletBeforeTamper = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  const inputFile = await prisma.projectFile.findUniqueOrThrow({ where: { id: uploadedFileId } });
  const inputPath = resolve(process.cwd(), "blobs", ...inputFile.relPath.split(/[\\/]/));
  await writeFile(inputPath, ">reviewed-sites\nAAAAGAATTCAAAAGGATCCAAAC\n", "utf8");
  const executionsBeforeTamper = fixtureExecutions;
  assert.equal(await runAgentWorker({ once: true }), true);
  const tamperResult = await prisma.agentRun.findUniqueOrThrow({ where: { id: tamperedRun.run.id } });
  assert.equal(tamperResult.status, "failed");
  // The shared staging verifier rejects the bytes before the fixed consumer.
  assert.equal(tamperResult.errorCode, "input_staging_hash_changed");
  assert.equal(fixtureExecutions, executionsBeforeTamper, "tampering must fail before any execution HTTP request");
  assert.equal(await prisma.agentRunEvent.count({ where: { runId: tamperedRun.run.id, type: "tool_start" } }), 0);
  assert.equal(await prisma.agentRunEvent.count({ where: { runId: tamperedRun.run.id, type: "completed" } }), 0);
  // A pre-execution failure has no trusted no-effect proof yet, so its freeze is
  // retained (fail-closed) instead of being refunded.
  const tamperBill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: tamperResult.billingJobId! } });
  assert.equal(tamperBill.status, "running");
  assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId } })).frozenFen, walletBeforeTamper.frozenFen);
});

test("cancellation arriving after reviewed child exit and artifact loss refunds once instead of hanging unknown", async (t) => {
  // Shares the upload/user fixture seeded by the reviewed-code cases above.
  if (toolchainSkip) return t.skip(toolchainSkip);
  assert.ok(uploadedFileId && uploadedProjectId && uploadedUserId && userToken, "the successful upload test must seed shared fixtures first");
  const [{ prisma }, { createParkedRun: submitRun }, { approveAndDispatchRun: approvePlan }, { runAgentWorker }] = await Promise.all([
    import("../src/lib/db"),
    import("./support/park-run"),
    import("../src/lib/agent/runtime/approve-and-dispatch"),
    import("../services/biomni-worker/worker"),
  ]);
  const userId = uploadedUserId;
  const projectId = uploadedProjectId;
  const token = userToken;
  const file = await prisma.projectFile.findUniqueOrThrow({ where: { id: uploadedFileId } });
  const inputPath = resolve(process.cwd(), "blobs", ...file.relPath.split(/[\\/]/));
  await writeFile(inputPath, originalFasta, "utf8");

  const created = await submitRun(new Request("http://localhost/api/runs", {
    method: "POST",
    headers: { "x-auth-token": token, "content-type": "application/json" },
    body: JSON.stringify({
      pipelineId: "biomni-v1", sampleCount: 1, cpus: 2,
      idempotencyKey: `reviewed-artifact-cancel-${process.pid}`,
      params: {
        execution: "reviewed-upstream-tool",
        reviewedTool: "find_restriction_sites",
        inputFileIds: [uploadedFileId],
        biomniArgs: { enzymes: ["EcoRI", "BamHI"], is_circular: false },
      },
    }),
  }));
  assert.equal(created.status, 201, await created.clone().text());
  const createdBody = await created.json() as {
    run: { id: string; inputHash: string };
    planRevision: { budget: Record<string, number> };
  };
  const runId = createdBody.run.id;
  const approved = await approvePlan(new Request("http://localhost/approve", {
    method: "POST",
    headers: { "x-auth-token": token, "content-type": "application/json" },
    body: JSON.stringify({ inputHash: createdBody.run.inputHash, budget: createdBody.planRevision.budget }),
  }), { params: Promise.resolve({ id: runId, revision: "1" }) });
  assert.equal(approved.status, 200, await approved.clone().text());

  const eventSeen = { value: false };
  const artifactDeleted = { value: false };
  const catchCancellationInjected = { value: false };
  let armed = false;
  let middlewareActive = true;
  prisma.$use(async (params, next) => {
    if (!middlewareActive) return next(params);

    if (params.model === "AgentRunEvent" && params.action === "create") {
      const data = params.args.data as { runId?: unknown; type?: unknown; payloadJson?: unknown };
      if (data.runId === runId && data.type === "tool_result") {
        const createdEvent = await next(params);
        eventSeen.value = true;
        const payload = JSON.parse(String(data.payloadJson)) as { sha256?: unknown };
        assert.equal(typeof payload.sha256, "string");
        assert.match(payload.sha256 as string, /^[a-f0-9]{64}$/);
        const staged = join(process.env.BIOMNI_ARTIFACT_ROOT!, runId, payload.sha256 as string);
        const fs = await import("node:fs/promises");
        await fs.chmod(staged, 0o600);
        await fs.unlink(staged);
        artifactDeleted.value = true;
        armed = true;
        return createdEvent;
      }
    }

    const where = params.args?.where as { id?: unknown } | undefined;
    if (armed && !catchCancellationInjected.value && params.model === "AgentRun" && params.action === "findFirst" && where?.id === runId) {
      // Disarm before updateMany; the test mutation is outside the tool_result
      // transaction and cannot recursively intercept itself.
      middlewareActive = false;
      const changed = await prisma.agentRun.updateMany({
        where: { id: runId, status: "running", workerLeaseToken: { not: null } },
        data: { status: "cancelling", cancelRequestedAt: new Date() },
      });
      assert.equal(changed.count, 1, "catch-time cancellation must atomically mark the active lease");
      catchCancellationInjected.value = true;
    }
    return next(params);
  });

  const walletBefore = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  assert.equal(await runAgentWorker({ once: true }), true);
  assert.equal(eventSeen.value, true, "the real worker must persist tool_result before the artifact is removed");
  assert.equal(artifactDeleted.value, true, "the real staged artifact must be deleted after tool_result persistence");
  assert.equal(catchCancellationInjected.value, true, "cancellation must be injected only at the worker catch query");

  const cancelled = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
  assert.equal(cancelled.status, "cancelled");
  assert.ok(cancelled.cancelRequestedAt);
  assert.equal(cancelled.errorCode, null);
  // Fail-closed close: terminal cancellation without trusted close evidence
  // keeps the freeze, records the pending marker and never emits a settle.
  assert.equal(cancelled.billingSettledAt, null);
  assert.ok(await prisma.agentRunEvent.findFirst({ where: { runId, type: "billing_close_pending" } }));
  assert.equal(await prisma.agentRunEvent.count({ where: { runId, type: "execution_outcome_unknown" } }), 0);
  assert.equal(await prisma.agentRunEvent.count({ where: { runId, type: "completed" } }), 0);

  const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: cancelled.billingJobId! } });
  assert.equal(bill.status, "running");
  const ledger = await prisma.walletLedger.findMany({ where: { billId: bill.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(ledger.map((entry) => entry.kind).sort(), ["freeze"]);
  assert.equal(await prisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } }), 0);
  const refunded = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  assert.equal(refunded.frozenFen, walletBefore.frozenFen);
  assert.equal(refunded.availableFen, walletBefore.availableFen);

  assert.equal(await runAgentWorker({ once: true }), false, "a later worker tick must not reclaim or close the terminal run again");
  assert.equal(await prisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } }), 0);
  assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } })).status, "cancelled");
});

test("Go-only sessions resolve the same owned runtime across all run routes", async (t) => {
  // Shares the upload/user fixture seeded by the reviewed-code cases above.
  if (toolchainSkip) return t.skip(toolchainSkip);
  const { prisma } = await import("../src/lib/db");
  const user = await prisma.user.findUniqueOrThrow({ where: { id: uploadedUserId! } });
  const run = await prisma.agentRun.findFirstOrThrow({ where: { userId: user.id, status: "completed" } });
  const artifact = await prisma.agentArtifact.findFirstOrThrow({ where: { runId: run.id } });
  const savedFlag = process.env.BIOMNI_CONTROL_PROXY;
  const savedUrl = process.env.BIOMNI_CONTROL_URL;
  let meCalls = 0;
  const server = createServer((req, res) => {
    if (req.url !== "/v1/me" || req.headers.cookie !== "zs_session=go-runtime-only") {
      res.writeHead(401, { "content-type": "application/json" }); res.end('{"error":"unauthorized"}'); return;
    }
    meCalls++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ user: { phone: user.phone, displayName: "linked runtime" } }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  process.env.BIOMNI_CONTROL_PROXY = "1";
  process.env.BIOMNI_CONTROL_URL = `http://127.0.0.1:${address.port}`;
  const headers = { cookie: "zs_session=go-runtime-only", "content-type": "application/json" };
  const context = { params: Promise.resolve({ id: run.id }) };
  try {
    const runs = await import("../src/app/api/agent-runs/route");
    assert.equal((await runs.GET(new Request(`http://localhost/api/agent-runs?projectId=${run.projectId}`, { headers }))).status, 200);
    // Creation and dispatch are one request now: `POST` resolves the spec from
    // the submitted body and dispatches it immediately. There is no plan-bound
    // writer here — `tests/api-runs-direct.test.ts` pins the body contract, so a
    // resurrected AnalysisPlan-naming endpoint would fail there.
    assert.equal(typeof runs.POST, "function", "POST /api/agent-runs must stay the one-shot submission");
    const detail = await import("../src/app/api/agent-runs/[id]/route");
    assert.equal((await detail.GET(new Request("http://localhost/run", { headers }), context)).status, 200);
    const listing = await import("../src/app/api/agent-runs/[id]/artifacts/route");
    assert.equal((await listing.GET(new Request("http://localhost/artifacts", { headers }), context)).status, 200);
    const download = await import("../src/app/api/agent-runs/[id]/artifacts/[artifactId]/route");
    assert.equal((await download.GET(new Request("http://localhost/artifact", { headers }), { params: Promise.resolve({ id: run.id, artifactId: artifact.id }) })).status, 200);
    const events = await import("../src/app/api/agent-runs/[id]/events/route");
    const stream = await events.GET(new Request("http://localhost/events", { headers }), context);
    assert.equal(stream.status, 200); await stream.body?.cancel();
    const approve = await import("../src/lib/agent/runtime/approve-and-dispatch");
    assert.equal((await approve.approveAndDispatchRun(new Request("http://localhost/approve", { method: "POST", headers, body: "{}" }), { params: Promise.resolve({ id: run.id, revision: "1" }) })).status, 409);
    const cancel = await import("../src/app/api/agent-runs/[id]/cancel/route");
    assert.equal((await cancel.POST(new Request("http://localhost/cancel", { method: "POST", headers }), context)).status, 200);
    // One control-plane identity resolution per route below: list, detail,
    // artifact index, artifact download, event stream, approve, cancel. It was
    // 8 while the plan-bound create endpoint still existed; that writer is
    // retired with the plan layer, so the count tracks the surviving routes.
    assert.equal(meCalls, 7);
    assert.equal(await prisma.user.count({ where: { phone: user.phone } }), 1);
    assert.equal(await prisma.taskBill.count({ where: { jobId: run.billingJobId! } }), 1);
  } finally {
    restoreEnv("BIOMNI_CONTROL_PROXY", savedFlag);
    restoreEnv("BIOMNI_CONTROL_URL", savedUrl);
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
});
