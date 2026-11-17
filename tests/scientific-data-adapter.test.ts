import { installPrestartFenceFixture } from "./fixtures/prestart-fence-setup";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createServer, type Server } from "node:http";
import { execFileSync } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "scientific-data-adapter-"));
const dbFile = join(root, "test.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_POLLER_ENABLED = "0";
process.env.BIOGENIUS_A1_WORKER_TOKEN = "synthetic-local-test-token-not-a-credential";
process.env.SESSION_SECRET = "synthetic-scientific-adapter-session";
process.env.BIOGENIUS_ARTIFACT_ROOT = join(root, "artifacts");

let prisma: typeof import("../src/lib/db").prisma;
let server: Server;
let endpoint = "";
let staged: typeof import("../src/lib/agent/runtime/input-staging");
let scientific: typeof import("../services/biomni-worker/scientific-data-adapter");
let uploaded: Array<{ metadata: Record<string, unknown>; bytes: Buffer; length: string | undefined }> = [];
let executeBody: Record<string, unknown> | null = null;
let requestOrder: string[] = [];
const ownedBlobRoots: string[] = [];
const sequence = Buffer.from(">example\nACGTACGT\n", "utf8");
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const outputBytes = Buffer.from("gene\tvalue\nTP53\t2.5\n", "utf8");
const artifactIdentityDigest = sha("run-owner-project-file-receipt-identity");

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  // This is the newly owned test DB, before any test data exists. Prisma cannot
  // express the canonical CHECK constraints or unique-index readiness contract.
  const migrated = new DatabaseSync(dbFile);
  try {
    migrated.exec("BEGIN IMMEDIATE");
    for (const table of ["AgentExecutionGrant", "RuntimeBillingCloseEvidence", "RuntimeBillingCloseIntent", "RuntimeExecutionProvenance", "RuntimeNeverStartedCancelProof", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch", "RuntimePrestartFailureFence"]) {
      const count = migrated.prepare(`SELECT count(*) AS n FROM "${table}"`).get();
      assert.equal(Number(count?.n),0,`refusing to replace nonempty ${table}`);
      migrated.exec(`DROP TABLE "${table}"`);
    }
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_execution_grant.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_closing_seal.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_billing_close_intent.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_execution_provenance.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_never_started_cancel.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_funding_origin.sql"),"utf8"));
    installPrestartFenceFixture(migrated);
    migrated.exec("COMMIT");
  } catch (error) { migrated.exec("ROLLBACK"); throw error; } finally { migrated.close(); }
  ({ prisma } = await import("../src/lib/db"));
  staged = await import("../src/lib/agent/runtime/input-staging");
  scientific = await import("../services/biomni-worker/scientific-data-adapter");
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const bytes = Buffer.concat(chunks);
    if (req.method === "POST" && req.url === "/v2/authorized-runs/execute") {
      executeBody = JSON.parse(bytes.toString("utf8")) as Record<string, unknown>;
      requestOrder.push("execute");
      res.writeHead(202, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "accepted", runId: executeBody.runId, revision: executeBody.revision,
        requestDigest: req.headers["x-biogenius-request-digest"], dispatchId: req.headers["x-biogenius-dispatch-id"] }));
      return;
    }
    if (req.method === "POST") {
      const encoded = String(req.headers["x-biogenius-input-metadata"] || "");
      const metadata = JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) as Record<string, unknown>;
      uploaded.push({ metadata, bytes, length: req.headers["content-length"] });
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ receiptId: "123e4567-e89b-42d3-a456-426614174000", identityDigest: sha(JSON.stringify(metadata)) }));
      return;
    }
    if (req.method === "GET") {
      if (req.headers["x-biogenius-artifact-digest"] !== artifactIdentityDigest) {
        res.writeHead(403).end();
        return;
      }
      res.writeHead(200, { "content-type": "text/tab-separated-values", "content-length": String(outputBytes.length) });
      res.end(outputBytes);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.BIOGENIUS_A1_WORKER_URL = endpoint;
  process.env.BIOGENIUS_A1_WORKER_TOKEN = "synthetic-local-test-token-not-a-credential";
  process.env.BIOGENIUS_A1_DATA_POLICY = scientific.SCIENTIFIC_DATA_POLICY;
});

after(async () => {
  if (server) await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  await prisma?.$disconnect();
  for (const path of ownedBlobRoots) await rm(path, { recursive: true, force: true });
  await rm(root, { recursive: true, force: true });
});

async function createFixture() {
  const ownerId = randomUUID();
  const user = await prisma.user.create({ data: { id: ownerId, phone: ownerId, nickname: "test", orgName: "test", wallet: { create: { availableFen: 100_000 } } } });
  const project = await prisma.project.create({ data: { userId: user.id, name: "scientific-adapter-test" } });
  const runId = randomUUID();
  const fileId = `cm2fixture${randomUUID().replaceAll("-", "")}`;
  const blobsRoot = join(root, "blobs");
  const relPath = `${user.id}/${project.id}/in/sequence.fasta`;
  const path = join(blobsRoot, relPath);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, sequence);
  await prisma.projectFile.create({ data: { id: fileId, projectId: project.id, kind: "input", name: "sequence.fasta", relPath, size: BigInt(sequence.length), sha256: sha(sequence) } });
  return { user, project, runId, fileId, blobsRoot };
}

function approved(fixture: Awaited<ReturnType<typeof createFixture>>) {
  return {
    runId: fixture.runId, inputHash: "a".repeat(64), revision: 2,
    budget: { cpuSeconds: 30, memoryMb: 512, maxToolCalls: 1 },
    userId: fixture.user.id, projectId: fixture.project.id, signal: new AbortController().signal,
    plan: { params: { execution: "a1", inputFileIds: [fixture.fileId], outputFiles: ["result.tsv"] } },
    onEvent: async () => undefined,
  };
}

test("uploads verified bytes as a bounded raw stream with exact identity and collects only declared artifacts", async () => {
  const fixture = await createFixture();
  uploaded = [];
  const input = approved(fixture);
  const frozen = (await staged.stageApprovedInputs({
    runId: input.runId, ownerId: input.userId, projectId: input.projectId, inputHash: input.inputHash,
    revision: input.revision, params: input.plan.params, blobsRoot: fixture.blobsRoot,
  })).snapshot;
  const extras = await scientific.prepareScientificInputs(input, frozen, endpoint, "test-token", { blobsRoot: fixture.blobsRoot });
  assert.equal(uploaded.length, 1);
  assert.deepEqual(Object.keys(uploaded[0].metadata), ["runId", "revision", "inputHash", "ownerId", "projectId", "fileId", "name", "sha256", "sizeBytes"]);
  assert.equal(uploaded[0].bytes.toString("utf8"), sequence.toString("utf8"));
  assert.equal(uploaded[0].length, String(sequence.length));
  assert.equal(uploaded[0].metadata.fileId, fixture.fileId);
  assert.equal(uploaded[0].metadata.sha256, sha(sequence));
  assert.equal(extras.inputReceipts[0].receiptId, "123e4567-e89b-42d3-a456-426614174000");
  assert.equal(JSON.stringify(extras).includes(fixture.blobsRoot), false);

  const outputs = await scientific.collectScientificOutputs(input, [{
    name: "result.tsv", uri: `biomni-rpc-artifact:123e4567-e89b-42d3-a456-426614174000:${artifactIdentityDigest}`,
    sha256: sha(outputBytes), sizeBytes: outputBytes.length, mediaType: "text/tab-separated-values",
  }], endpoint, "test-token");
  assert.equal(outputs?.length, 1);
  assert.equal(outputs?.[0].name, "result.tsv");
  assert.equal(outputs?.[0].sha256, sha(outputBytes));
  assert.equal(outputs?.[0].metadata && JSON.stringify(outputs[0].metadata).includes("biomni-rpc-artifact:"), false);
});

test("frozen snapshot mismatch and undeclared output fail closed", async () => {
  const fixture = await createFixture();
  uploaded = [];
  const input = approved(fixture);
  const frozen = (await staged.stageApprovedInputs({
    runId: input.runId, ownerId: input.userId, projectId: input.projectId, inputHash: input.inputHash,
    revision: input.revision, params: input.plan.params, blobsRoot: fixture.blobsRoot,
  })).snapshot;
  await assert.rejects(scientific.prepareScientificInputs(input, { ...frozen, inputHash: "b".repeat(64) }, endpoint, "test-token", { blobsRoot: fixture.blobsRoot }), /scientific_input_snapshot_mismatch/);
  assert.equal(uploaded.length, 0, "reject frozen mismatch before HTTP");
  await assert.rejects(scientific.collectScientificOutputs(input, [], endpoint, "test-token"), /a1_execution_outcome_unknown/);
  const noOutputPlan = { ...input, plan: { params: { execution: "a1", outputFiles: [] } } };
  await assert.rejects(scientific.collectScientificOutputs(noOutputPlan, [{ name: "extra.tsv" }], endpoint, "test-token"), /a1_execution_outcome_unknown/);
});

test("loopback authorized client accepts only a completed sandbox observation", async () => {
  const previous = process.env.BIOGENIUS_A1_AUTHORIZED_DATA_PLANE;
  process.env.BIOGENIUS_A1_AUTHORIZED_DATA_PLANE = "loopback";
  const { createServer: createLocalServer } = await import("node:http");
  const runId = randomUUID();
  const input = {
    runId, inputHash: "d".repeat(64), revision: 1, budget: { cpuSeconds: 2, memoryMb: 128, maxToolCalls: 1 },
    plan: { specId: "plan", pipelineId: "pipe", params: { execution: "a1", inputFileIds: ["sample1"], outputFiles: [] } },
    userId: "owner1", projectId: "project1", signal: new AbortController().signal, onEvent: async () => undefined,
  };
  const wire = {
    stagedInputs: {
      runId, revision: 1, inputHash: input.inputHash, ownerId: "owner1", projectId: "project1",
      inputs: [{ runId, revision: 1, inputHash: input.inputHash, ownerId: "owner1", projectId: "project1", fileId: "sample1", name: "sample.txt", sha256: "e".repeat(64), sizeBytes: 4 }],
    },
    inputReceipts: [{ fileId: "sample1", receiptId: "123e4567-e89b-42d3-a456-426614174000", identityDigest: "e".repeat(64) }],
  };
  const digest = () => "a".repeat(64);
  const start = (status: number, payload: unknown) => new Promise<{ close: () => Promise<void>; base: string }>((resolveListen) => {
    const local = createLocalServer((_req, res) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    });
    local.listen(0, "127.0.0.1", () => resolveListen({
      base: `http://127.0.0.1:${(local.address() as { port: number }).port}`,
      close: () => new Promise<void>((done) => local.close(() => done())),
    }));
  });
  try {
    const accepted = await start(202, { status: "accepted" });
    await assert.rejects(scientific.executeLoopbackAuthorizedRun(input, wire, accepted.base, "token", digest), /a1_execution_outcome_unknown/);
    await accepted.close();
    const stub = await start(200, { status: "completed", text: "done", artifacts: [] });
    await assert.rejects(scientific.executeLoopbackAuthorizedRun(input, wire, stub.base, "token", digest), /a1_execution_outcome_unknown/);
    await stub.close();
    const observed = await start(200, { status: "completed", text: "BIOMNI_DATA_PLANE:{\"inputs\":[{\"path\":\"/inputs/f_sample1\"}]}", artifacts: [] });
    const result = await scientific.executeLoopbackAuthorizedRun(input, wire, observed.base, "token", digest);
    assert.match(result.text, /\/inputs\/f_sample1/);
    await observed.close();
    delete process.env.BIOGENIUS_A1_AUTHORIZED_DATA_PLANE;
    await assert.rejects(scientific.executeLoopbackAuthorizedRun(input, wire, "http://127.0.0.1:9", "token", digest), /authorized_dispatch_unavailable/);
  } finally {
    if (previous === undefined) delete process.env.BIOGENIUS_A1_AUTHORIZED_DATA_PLANE;
    else process.env.BIOGENIUS_A1_AUTHORIZED_DATA_PLANE = previous;
  }
});

test("policy gate recognizes only the explicitly selected wire contract", () => {
  const saved = process.env.BIOGENIUS_A1_DATA_POLICY;
  delete process.env.BIOGENIUS_A1_DATA_POLICY;
  assert.equal(scientific.scientificDataPolicyEnabled(), false);
  process.env.BIOGENIUS_A1_DATA_POLICY = "some-other-policy";
  assert.equal(scientific.scientificDataPolicyEnabled(), false);
  process.env.BIOGENIUS_A1_DATA_POLICY = scientific.SCIENTIFIC_DATA_POLICY;
  assert.equal(scientific.scientificDataPolicyEnabled(), true);
  if (saved === undefined) delete process.env.BIOGENIUS_A1_DATA_POLICY; else process.env.BIOGENIUS_A1_DATA_POLICY = saved;
});

test("A1 adapter includes empty approved input context and persists its receipt before execute POST", async () => {
  const { executeApprovedPlan } = await import("../services/biomni-worker/adapter");
  const runId = randomUUID();
  const snapshot: import("../src/lib/agent/runtime/input-staging").StagedInputsSnapshot = {
    schema: 1, runId, ownerId: "owner-cuid", projectId: "project-cuid", inputHash: "c".repeat(64), revision: 1, inputs: [],
  };
  const { DatabaseSync } = await import("node:sqlite");
  const { ExecutionGrantStore, EXECUTION_GRANT_SQLITE_DDL } = await import("../src/lib/agent/runtime/a1-execution-grant-store");
  const { prepareA1Dispatch, DISPATCH_EPOCH_DDL, DISPATCH_EPOCH_TRIGGERS } = await import("../src/lib/agent/runtime/a1-dispatch-authority");
  const { CLOSING_SEAL_DDL, CLOSING_SEAL_TRIGGERS } = await import("../src/lib/agent/runtime/a1-closing-seal-schema");
  const { CLOSE_EVIDENCE_DDL, CLOSE_INTENT_DDL, CLOSE_INDEX_DDLS } = await import("../src/lib/agent/runtime/runtime-billing-close-intent");
  const { OUTCOME_DISPATCH_DDL, OUTCOME_RECEIPT_DDL, OUTCOME_TRIGGERS } = await import("../src/lib/agent/runtime/runtime-execution-outcome-store");
  const { PROVENANCE_DDL, PROVENANCE_TRIGGERS } = await import("../src/lib/agent/runtime/runtime-execution-provenance");
  const db = new DatabaseSync(join(root, `dispatch-${runId}.db`));
  db.exec(`CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,status TEXT,approvedPlanRevisionId TEXT,
    cancelRequestedAt INTEGER,workerLeaseToken TEXT,workerLeaseUntil INTEGER,billingJobId TEXT);
    CREATE TABLE AgentPlanRevision(id TEXT PRIMARY KEY,runId TEXT,status TEXT,approvedByUserId TEXT,approvedAt INTEGER,
    planJson TEXT,budgetJson TEXT,inputHash TEXT,revision INTEGER);
    CREATE TABLE Job(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,adapter TEXT,externalId TEXT,workflowMetaJson TEXT);
    CREATE TABLE TaskBill(id TEXT PRIMARY KEY,jobId TEXT,userId TEXT,status TEXT,billingAuthority TEXT,controlBillId TEXT,frozenFen INTEGER);`);
  db.exec(EXECUTION_GRANT_SQLITE_DDL); db.exec(CLOSING_SEAL_DDL); for (const ddl of CLOSING_SEAL_TRIGGERS) db.exec(ddl);
  db.exec(CLOSE_EVIDENCE_DDL); db.exec(CLOSE_INTENT_DDL); for (const ddl of CLOSE_INDEX_DDLS) db.exec(ddl);
  db.exec(OUTCOME_DISPATCH_DDL); db.exec(OUTCOME_RECEIPT_DDL); for (const ddl of OUTCOME_TRIGGERS) db.exec(ddl);
  db.exec(readFileSync(resolve("prisma/sql/20261030_a1_registration_receipt.sql"), "utf8"));
  db.exec(readFileSync(resolve("prisma/sql/20261102_runtime_prestart_failure_fence.sql"), "utf8"));
  db.exec(DISPATCH_EPOCH_DDL); db.exec("INSERT INTO A1DispatchEpoch VALUES(1,0)"); for (const ddl of DISPATCH_EPOCH_TRIGGERS) db.exec(ddl);
  db.exec(PROVENANCE_DDL); for (const ddl of PROVENANCE_TRIGGERS) db.exec(ddl);
  const revisionId = randomUUID(), lease = "synthetic-dispatch-lease", digest = "a".repeat(64);
  db.prepare("INSERT INTO Job VALUES(?,?,?,?,?,?)").run("job1",snapshot.ownerId,snapshot.projectId,"agent-runtime",`agent-runtime:${runId}`,"{}");
  db.prepare("INSERT INTO TaskBill VALUES(?,?,?,?,?,?,?)").run("bill1","job1",snapshot.ownerId,"running","local","",100);
  db.prepare("INSERT INTO AgentRun VALUES(?,?,?,?,?,NULL,?,?,?)").run(runId,snapshot.ownerId,snapshot.projectId,"running",revisionId,lease,900_000,"job1");
  db.prepare("INSERT INTO AgentPlanRevision VALUES(?,?,?,?,?,?,?,?,?)").run(revisionId,runId,"approved",snapshot.ownerId,1,"{}","{}",snapshot.inputHash,1);
  db.prepare("INSERT INTO RuntimeExecutionProvenance VALUES(?,?,?,?,?)").run(runId,snapshot.ownerId,snapshot.projectId,"dispatch-provenance-v1","pristine");
  const binding = { runId, revisionId, userId: snapshot.ownerId, projectId: snapshot.projectId };
  const manifest: import("../src/lib/agent/runtime/a1-approved-content").ApprovedContent = { schema:1, ...binding, revision:1,
    inputHash:snapshot.inputHash, planDigest:digest, budgetDigest:digest, modelPolicyDigest:digest, executionPolicyDigest:digest,
    imageDigest:`sha256:${digest}`, inputs:[], outputs:[] };
  const tx: import("../src/lib/agent/runtime/a1-execution-grant-store").GrantSql = {
    execute: async (sql, ...values) => Number(db.prepare(sql).run(...values).changes),
    query: async <T>(sql: string, ...values: (string | number | null)[]) => db.prepare(sql).all(...values) as T[],
  };
  const grantDb: import("../src/lib/agent/runtime/a1-execution-grant-store").GrantDatabase = { transaction: async fn => {
    db.exec("BEGIN IMMEDIATE"); try { const value = await fn(tx); db.exec("COMMIT"); return value; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  } };
  const keys = generateKeyPairSync("ec", { namedCurve:"prime256v1", publicKeyEncoding:{type:"spki",format:"pem"}, privateKeyEncoding:{type:"pkcs8",format:"pem"} });
  executeBody = null;
  requestOrder = [];
  try {
  const result = await executeApprovedPlan({
    runId, inputHash: snapshot.inputHash, revision: 1, budget: { cpuSeconds: 2, memoryMb: 256, maxToolCalls: 1 },
    plan: { params: { execution: "a1", outputFiles: [] } }, userId: snapshot.ownerId, projectId: snapshot.projectId,
    signal: new AbortController().signal, stagedInputs: snapshot,
    prepareA1Dispatch: requestDigest => prepareA1Dispatch({ db:grantDb,
      store: scoped => new ExecutionGrantStore(scoped, async () => manifest, () => 1000),
      assertFunded: async () => undefined, // Isolated transport fixture; funding authority is tested separately.
      principal: async () => ({ id:"synthetic-principal", instance:"synthetic-instance", deploymentId:"synthetic-deployment",
        signerId:"synthetic-signer", kid:"synthetic-outcome", outcomeKeyFingerprint:digest }),
      signingKey: async () => ({ kid:"synthetic-control", issuer:"node", audience:"python", publicKeyPem:keys.publicKey,
        privateKeyPem:keys.privateKey, notBeforeMs:0, notAfterMs:100_000 }), now:() => 1000 }, binding, lease, requestDigest),
    waitA1Completion: async () => ({ text:"empty-input-context-ok", artifacts:[] }), // Explicit synthetic monitor.
    onEvent: async (type, payload) => { if (type === "scientific_remote_dispatch") { requestOrder.push("receipt"); assert.equal(typeof (payload as Record<string, unknown>).requestDigest, "string"); } },
  });
  assert.equal(result.text, "empty-input-context-ok");
  assert.deepEqual(requestOrder, ["receipt", "execute"]);
  assert.ok(executeBody);
  assert.deepEqual(Object.keys(executeBody!.stagedInputs as object).sort(), ["inputHash", "inputs", "ownerId", "projectId", "revision", "runId"]);
  assert.deepEqual(executeBody!.inputReceipts, []);
  assert.equal(JSON.stringify(executeBody).includes("contract_only"), false);
  assert.equal(JSON.stringify(executeBody).includes("schema"), false);
  } finally { db.close(); }
});

test("A1 dispatch is blocked before any broker upload until model registration is acknowledged", async () => {
  const runtime = await import("../services/biomni-worker/worker");
  const { hashRunSpec } = await import("../src/lib/agent/runtime/run-spec");
  const preflight = await import("../src/lib/agent/runtime/preflight");
  const { freezeA1ModelPolicy } = await import("../src/lib/agent/runtime/a1-model-policy");
  const originalFetch = globalThis.fetch;
  const originalPolicy = process.env.BIOGENIUS_A1_DATA_POLICY;
  process.env.BIOGENIUS_A1_DATA_POLICY = scientific.SCIENTIFIC_DATA_POLICY;
  const fixture = await createFixture();
  const runId = fixture.runId;
  const userId = fixture.user.id;
  const projectId = fixture.project.id;
  const params = { execution: "a1", goal: "analyze approved sequence", inputFileIds: [fixture.fileId], outputFiles: [] };
  const plan = { id: `rs_${randomUUID().replaceAll("-", "")}`, userId, projectId, pipelineId: "biogenius-v1", paramsJson: JSON.stringify(params),
    cpus: 1, memMb: 512, timeSec: 30, sampleCount: 1 };
  const spec: import("../src/lib/agent/runtime/run-spec").RunSpec = { specId: plan.id, projectId, pipelineId: plan.pipelineId, params: JSON.parse(plan.paramsJson), cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount };
  const inputHash = await hashRunSpec(spec);
  const approvedPlan = { specId: plan.id, pipelineId: plan.pipelineId, params, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount,
    submissionBundle: preflight.freezeRuntimeSubmission(params) };
  const budget = { cpuSeconds: 30, memoryMb: 512, maxToolCalls: 12, maxCostFen: 1000 };
  const revision = await prisma.agentPlanRevision.create({ data: {
    runId, revision: 1, status: "approved", planJson: JSON.stringify(approvedPlan), inputHash,
    budgetJson: JSON.stringify(budget), approvedByUserId: userId,
  } });
  const jobId = `ar_${runId}`;
  await prisma.job.create({ data: {
    id: jobId, userId, projectId, pipelineId: plan.pipelineId, adapter: "agent-runtime",
    externalId: `agent-runtime:${runId}`, status: "running", workflowStage: "execute",
    workflowMetaJson: JSON.stringify({ agentRuntimeRunId: runId, billingAuthority: "local" }), cpus: 1, memMb: 512, timeSec: 30,
  } });
  await prisma.taskBill.create({ data: { id: `bill_${runId}`, userId, jobId, estimateFen: 1000, frozenFen: 1000, status: "running", billingAuthority: "local" } });
  await prisma.userWallet.update({ where: { userId }, data: { availableFen: 99_000, frozenFen: 1_000 } });
  await prisma.agentRun.create({ data: {
    id: runId, userId, projectId, status: "queued", engineVersion: "biogenius-biomni-runtime-v1",
    idempotencyKey: `scientific-registration-gate-${randomUUID()}`, inputHash, approvedPlanRevisionId: revision.id, billingJobId: jobId,
    budgetJson: JSON.stringify({ maxCostFen: 1000 }),
  } });
  // Newly queued synthetic fixture has never dispatched.
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeExecutionProvenance(runId,userId,projectId,protocol,state) VALUES (?,?,?,'dispatch-provenance-v1','pristine')", runId, userId, projectId);
  await prisma.agentRunEvent.create({ data: { runId, seq: 1, type: "approval_evidence", payloadJson: JSON.stringify({
    revision: 1, inputHash, approvedByUserId: userId,
  }) } });
  // A policy that verifies is not a registration acknowledgement: the gate must
  // still refuse dispatch, so this failure cannot be a frozen-policy mismatch.
  await prisma.platformConfig.create({ data: { namespace: "model-routing", key: "a1-platform-model-policy", version: 1,
    updatedByAdminId: "gate-test-admin", valueJson: JSON.stringify({ enabled: true, model: "deepseek-chat", rateVersion: "v1",
      rateSource: "operator", inputMicrofenPerMillion: 10, outputMicrofenPerMillion: 20, promptValidatorId: "bound-v1",
      contextSource: "operator", validUntil: "2099-01-01T00:00:00.000Z", maxCostMicrofen: 100, maxRequests: 2,
      maxPromptTokens: 1000, maxCompletionTokens: 100 }) } });
  await prisma.$transaction(tx => freezeA1ModelPolicy(tx, { runId, revisionId: revision.id, revision: 1, userId, projectId, inputHash }));
  let executeRequests = 0;
  let uploadRequests = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname;
    if (path === "/v1/approved-runs/execute" || path === "/v2/authorized-runs/execute") executeRequests += 1;
    if (path.includes("/inputs/")) uploadRequests += 1;
    return new Response(JSON.stringify({ error: "gate_test_unreachable_http" }), { status: 500, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try { assert.equal(await runtime.workOneAgentRun(), true); }
  finally {
    globalThis.fetch = originalFetch;
    if (originalPolicy === undefined) delete process.env.BIOGENIUS_A1_DATA_POLICY; else process.env.BIOGENIUS_A1_DATA_POLICY = originalPolicy;
  }
  const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
  assert.equal(run.status, "failed");
  assert.equal(run.errorCode, "a1_model_registration_unconfirmed");
  // The refusal is pre-execution, but a local gate refusal is not financial
  // no-effect proof: settlement stays deferred to the close-evidence reconciler.
  assert.equal(run.billingSettledAt, null);
  assert.ok(await prisma.agentRunEvent.findFirst({ where: { runId, type: "billing_close_pending" } }));
  assert.equal(uploadRequests, 0, "the gate must refuse before any approved input reaches the broker");
  assert.equal(executeRequests, 0);
  assert.equal(await prisma.agentRunEvent.count({ where: { runId, type: "scientific_remote_dispatch" } }), 0);
  const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId } });
  const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  assert.equal(bill.status, "running");
  assert.equal(bill.actualFen, 0);
  assert.equal(wallet.frozenFen, 1_000);
  assert.equal(await prisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } }), 0);
});

test("scientific input upload refusal sends no execute request and leaves no dispatch receipt", async () => {
  const adapter = await import("../services/biomni-worker/adapter");
  const { hashRunSpec } = await import("../src/lib/agent/runtime/run-spec");
  const preflight = await import("../src/lib/agent/runtime/preflight");
  const originalFetch = globalThis.fetch;
  const originalPolicy = process.env.BIOGENIUS_A1_DATA_POLICY;
  process.env.BIOGENIUS_A1_DATA_POLICY = scientific.SCIENTIFIC_DATA_POLICY;
  const fixture = await createFixture();
  const runId = fixture.runId;
  const userId = fixture.user.id;
  const projectId = fixture.project.id;
  const params = { execution: "a1", goal: "analyze approved sequence", inputFileIds: [fixture.fileId], outputFiles: [] };
  const plan = { id: `rs_${randomUUID().replaceAll("-", "")}`, userId, projectId, pipelineId: "biogenius-v1", paramsJson: JSON.stringify(params),
    cpus: 1, memMb: 512, timeSec: 30, sampleCount: 1 };
  const spec: import("../src/lib/agent/runtime/run-spec").RunSpec = { specId: plan.id, projectId, pipelineId: plan.pipelineId, params: JSON.parse(plan.paramsJson), cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount };
  const inputHash = await hashRunSpec(spec);
  const relPath = `${userId}/${projectId}/in/sequence.fasta`;
  const sourcePath = resolve("blobs", relPath);
  ownedBlobRoots.push(resolve("blobs", userId));
  await mkdir(dirname(sourcePath), { recursive: true });
  await writeFile(sourcePath, sequence);
  await prisma.projectFile.update({ where: { id: fixture.fileId }, data: { relPath } });
  const stagedSnapshot = (await staged.stageApprovedInputs({
    runId, ownerId: userId, projectId, inputHash, revision: 1, params, blobsRoot: resolve("blobs"),
  })).snapshot;
  const approvedPlan = { specId: plan.id, pipelineId: plan.pipelineId, params, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount,
    submissionBundle: preflight.freezeRuntimeSubmission(params) };
  const budget = { cpuSeconds: 30, memoryMb: 512, maxToolCalls: 12, maxCostFen: 1000 };
  let executeRequests = 0;
  let uploadRequests = 0;
  const events: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname;
    if (path === "/v1/approved-runs/execute" || path === "/v2/authorized-runs/execute") executeRequests += 1;
    if (path.includes("/inputs/")) uploadRequests += 1;
    return new Response(JSON.stringify({ error: "synthetic_upload_refused" }), { status: 503, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await assert.rejects(
      adapter.executeApprovedPlan({
        runId, inputHash, revision: 1, budget, plan: approvedPlan, userId, projectId,
        signal: new AbortController().signal, stagedInputs: stagedSnapshot,
        onEvent: async (type: string) => { events.push(type); },
      }),
      { message: "scientific_input_upload_failed" },
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalPolicy === undefined) delete process.env.BIOGENIUS_A1_DATA_POLICY; else process.env.BIOGENIUS_A1_DATA_POLICY = originalPolicy;
  }
  assert.equal(uploadRequests, 1, "the refused upload must be attempted exactly once");
  assert.equal(executeRequests, 0, "broker upload rejection is known to precede execute HTTP");
  assert.equal(events.includes("scientific_remote_dispatch"), false, "no dispatch receipt may be persisted for a refused upload");
});

test("scientific recovery accepts only digest-scoped, locally requested, cleanup-verified cancellation", async () => {
  const { terminalRemoteOutcome } = await import("../services/biomni-worker/worker");
  const startedAt = new Date(Date.now() - 5_000);
  const remote = {
    runId: randomUUID(), revision: 1, requestDigest: "d".repeat(64), status: "cancelled" as const,
    errorCode: "execution_cancelled", endedAt: new Date(startedAt.getTime() + 2_000).toISOString(), cleanupVerified: true,
  };
  assert.deepEqual(terminalRemoteOutcome(remote, startedAt, { scientificData: true, locallyCancelled: true }), {
    status: "cancelled", errorCode: "execution_cancelled", endedAt: new Date(startedAt.getTime() + 2_000),
  });
  assert.equal(terminalRemoteOutcome(remote, startedAt, { scientificData: true, locallyCancelled: false }), null);
  assert.equal(terminalRemoteOutcome(remote, startedAt, { scientificData: false, locallyCancelled: true }), null);
  assert.equal(terminalRemoteOutcome({ ...remote, cleanupVerified: false }, startedAt, { scientificData: true, locallyCancelled: true }), null);
  assert.equal(terminalRemoteOutcome({ ...remote, status: "failed", errorCode: "sandbox_timeout" }, startedAt, { scientificData: true }), null,
    "scientific proof must not broaden the reviewed-tool failure allowlist");
});

test("scientific recovery settles a retired cancellation tombstone only on local cancel and cleanup proof", async () => {
  const { terminalRemoteOutcome } = await import("../services/biomni-worker/worker");
  const startedAt = new Date(Date.now() - 5_000);
  const endedAt = new Date(startedAt.getTime() + 2_000);
  const remote = {
    runId: randomUUID(), revision: 1, requestDigest: "d".repeat(64), status: "cancellation_retention_expired" as const,
    errorCode: "cancellation_retention_expired", endedAt: endedAt.toISOString(), cleanupVerified: true,
  };
  // The window closed, but the tombstone still refused the claim. Settling is
  // what stops the run from being unknown forever with its budget still held.
  assert.deepEqual(terminalRemoteOutcome(remote, startedAt, { scientificData: true, locallyCancelled: true }), {
    status: "cancelled", errorCode: "cancellation_retention_expired", endedAt,
  });
  assert.deepEqual(terminalRemoteOutcome(remote, startedAt, { reviewedSandbox: true, locallyCancelled: true }), {
    status: "cancelled", errorCode: "cancellation_retention_expired", endedAt,
  });
  assert.equal(terminalRemoteOutcome({ ...remote, cleanupVerified: false }, startedAt, { scientificData: true, locallyCancelled: true }), null);
  assert.equal(terminalRemoteOutcome(remote, startedAt, { scientificData: true, locallyCancelled: false }), null);
  assert.equal(terminalRemoteOutcome(remote, startedAt, { scientificData: false, locallyCancelled: true }), null);
  assert.equal(terminalRemoteOutcome({ ...remote, errorCode: "execution_cancelled" }, startedAt, { scientificData: true, locallyCancelled: true }), null,
    "only the retired code proves the tombstone outlived its window");
  assert.equal(terminalRemoteOutcome({ ...remote, endedAt: new Date(Date.now() + 10 * 60_000).toISOString() }, startedAt, { scientificData: true, locallyCancelled: true }), null,
    "a future endedAt is not evidence of a settled cancellation");
  assert.equal(terminalRemoteOutcome({ ...remote, endedAt: undefined }, startedAt, { scientificData: true, locallyCancelled: true }), null);
});

test("scientific controller failure stays unknown until authorized-v2 terminal evidence is integrated", async () => {
  const runtime = await import("../services/biomni-worker/worker");
  const { hashRunSpec } = await import("../src/lib/agent/runtime/run-spec");
  const preflight = await import("../src/lib/agent/runtime/preflight");
  const adapter = await import("../services/biomni-worker/adapter");
  const fixture = await createFixture();
  const runId = fixture.runId, userId = fixture.user.id, projectId = fixture.project.id;
  const params = { execution: "a1", goal: "approved computation", inputFileIds: [], outputFiles: [] };
  const plan = { id: `rs_${randomUUID().replaceAll("-", "")}`, userId, projectId, pipelineId: "biogenius-v1",
    paramsJson: JSON.stringify(params), cpus: 1, memMb: 512, timeSec: 30, sampleCount: 1 };
  const spec: import("../src/lib/agent/runtime/run-spec").RunSpec = { specId: plan.id, projectId, pipelineId: plan.pipelineId, params: JSON.parse(plan.paramsJson), cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount };
  const inputHash = await hashRunSpec(spec);
  const approvedPlan = { specId: plan.id, pipelineId: plan.pipelineId, params, cpus: 1, memMb: 512, timeSec: 30, sampleCount: plan.sampleCount,
    submissionBundle: preflight.freezeRuntimeSubmission(params) };
  const budget = { cpuSeconds: 30, memoryMb: 512, maxToolCalls: 12, maxCostFen: 1000 };
  const revision = await prisma.agentPlanRevision.create({ data: { runId, revision: 1, status: "approved",
    planJson: JSON.stringify(approvedPlan), inputHash, budgetJson: JSON.stringify(budget), approvedByUserId: userId } });
  const jobId = `ar_${runId}`;
  await prisma.job.create({ data: { id: jobId, userId, projectId, pipelineId: plan.pipelineId, adapter: "agent-runtime",
    externalId: `agent-runtime:${runId}`, status: "running", workflowStage: "execute", cpus: 1, memMb: 512, timeSec: 30,
    workflowMetaJson: JSON.stringify({ agentRuntimeRunId: runId, billingAuthority: "local" }) } });
  await prisma.taskBill.create({ data: { id: `bill_${runId}`, userId, jobId, estimateFen: 1000, frozenFen: 1000, status: "running", billingAuthority: "local" } });
  await prisma.userWallet.update({ where: { userId }, data: { availableFen: 99000, frozenFen: 1000 } });
  const startedAt = new Date(Date.now() - 10000);
  await prisma.agentRun.create({ data: { id: runId, userId, projectId, status: "execution_unknown",
    engineVersion: "biogenius-biomni-runtime-v1", idempotencyKey: `recover-${randomUUID()}`, inputHash,
    approvedPlanRevisionId: revision.id, billingJobId: jobId, startedAt, budgetJson: JSON.stringify(budget) } });
  // Synthetic recovery history in this private DB, not production evidence.
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeExecutionProvenance(runId,userId,projectId,protocol,state) VALUES (?,?,?,'dispatch-provenance-v1','started')", runId, userId, projectId);
  const context = { runId, revision: 1, inputHash, ownerId: userId, projectId, inputs: [] };
  const wireExtras = { stagedInputs: context, inputReceipts: [] };
  const input = { runId, revision: 1, inputHash, userId, projectId, plan: approvedPlan, budget,
    signal: new AbortController().signal, onEvent: async () => undefined };
  const requestDigest = scientific.scientificWireRequestDigest(input, wireExtras, runtime.computeRpcRequestDigest);
  await prisma.agentRunEvent.create({ data: { runId, seq: 1, type: "approval_evidence", payloadJson: JSON.stringify({
    revision: 1, inputHash, stagedInputs: { schema: 1, ...context } }) } });
  await prisma.agentRunEvent.create({ data: { runId, seq: 2, type: "scientific_remote_dispatch", payloadJson: JSON.stringify(
    scientific.scientificDispatchReceipt(input, wireExtras, requestDigest, runtime.computeRpcRequestDigest)) } });
  const originalFetch = globalThis.fetch;
  let proof = false, digest = "f".repeat(64), posts = 0;
  globalThis.fetch = async (_url, init) => {
    if (init?.method === "POST") posts++;
    return new Response(JSON.stringify({ runId, revision: 1, requestDigest: digest, status: "failed", errorCode: "sandbox_controller_failed",
      cleanupVerified: proof, endedAt: new Date(startedAt.getTime() + 1000).toISOString() }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    assert.equal(await runtime.workOneAgentRun(), false);
    digest = requestDigest;
    assert.equal(await runtime.workOneAgentRun(), false);
    assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId } })).frozenFen, 1000);
    proof = true;
    // authorized-v2 terminal evidence is not integrated, so even a
    // cleanup-verified controller failure must stay unknown and funded.
    assert.equal(await runtime.workOneAgentRun(), false);
    const closed = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
    assert.equal(closed.status, "execution_unknown");
    assert.equal(closed.billingSettledAt, null);
    assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId } })).frozenFen, 1_000);
    assert.equal((await prisma.taskBill.findUniqueOrThrow({ where: { jobId } })).actualFen, 0);
    assert.equal(await runtime.workOneAgentRun(), false);
    assert.equal(await prisma.walletLedger.count({ where: { billId: `bill_${runId}`, kind: "settle" } }), 0);
    assert.equal(posts, 0, "reconciliation must never replay execution or provider requests");
  } finally { globalThis.fetch = originalFetch; }
});
