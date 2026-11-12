import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
const fixtureEnvNames = ["NODE_ENV", "BIOGENIUS_TEST_MODE", "BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE", "BIOGENIUS_A1_GATE"] as const;
const originalFixtureEnv = Object.fromEntries(fixtureEnvNames.map(key => [key, process.env[key]]));
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// Staging/freeze scenarios need the frozen wallet gate (default is biomni).
process.env.BIOGENIUS_A1_GATE = "frozen";
// Only authorizes synthetic epochs in this newly owned fixture database.
const fixtureVerifier: FundingEpochVerifier = async claim => ({authorized:true,epochId:claim.epochId,protocol:claim.protocol,authority:claim.authority,scopeJson:claim.scopeJson,evidenceDigest:claim.evidenceDigest});
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { link, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { randomUUID, createHash } from "node:crypto";

// Bind a new private database BEFORE loading any application module.
const root = mkdtempSync(join(tmpdir(), "a1-input-staging-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_POLLER_ENABLED = "0";
process.env.BIOGENIUS_A1_WORKER_TOKEN = "synthetic-local-test-token-not-a-credential";
process.env.SESSION_SECRET = "synthetic-a1-staging-session-only";
let prisma: typeof import("../src/lib/db").prisma;
let auth: typeof import("../src/lib/auth");
let confirm: typeof import("../src/app/api/plans/[id]/confirm/route").POST;
let lock: typeof import("../src/lib/plan/lock").lockChatPlan;
let work: typeof import("../services/biomni-worker/worker").workOneAgentRun;
let staging: typeof import("../src/lib/agent/runtime/input-staging");
let rpc: Server;
const received: Record<string, any>[] = [];

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(join(root, "test.db")).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  // This is the newly owned test DB, before any test data exists. Prisma cannot
  // express the canonical CHECK constraints or unique-index readiness contract.
  const migrated = new DatabaseSync(join(root, "test.db"));
  try {
    migrated.exec("BEGIN IMMEDIATE");
    for (const table of ["AgentExecutionGrant", "RuntimeBillingCloseEvidence", "RuntimeBillingCloseIntent", "RuntimeExecutionProvenance", "RuntimeNeverStartedCancelProof", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch", "AgentModelRegistrationReceipt", "RuntimePrestartFailureFence"]) {
      const count = migrated.prepare(`SELECT count(*) AS n FROM "${table}"`).get();
      assert.equal(Number(count?.n),0,`refusing to replace nonempty ${table}`);
      migrated.exec(`DROP TABLE "${table}"`);
    }
    migrated.exec(readFileSync(resolve("prisma/sql/20261030_a1_registration_receipt.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_execution_grant.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_closing_seal.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_billing_close_intent.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_execution_provenance.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_never_started_cancel.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_funding_origin.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_execution_outcome.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_prestart_failure_fence.sql"),"utf8"));
    migrated.exec("COMMIT");
  } catch (error) { migrated.exec("ROLLBACK"); throw error; } finally { migrated.close(); }
  setFundingFixtureResolverForTests(async identity => ({epochId:`fixture-${identity.userId}`,options:{testOnlyVerifier:fixtureVerifier}}));
  ({ prisma } = await import("../src/lib/db"));
  // Isolated fixture, not a default platform policy or a real broker registration.
  await prisma.platformConfig.create({ data: {
    namespace: "model-routing", key: "a1-platform-model-policy", version: 1,
    updatedByAdminId: "synthetic-test",
    valueJson: JSON.stringify({ enabled: true, model: "synthetic-model", rateVersion: "test-v1",
      rateSource: "synthetic-test", contextSource: "synthetic-test", promptValidatorId: "test-bound-v1",
      validUntil: new Date(Date.now() + 3_600_000).toISOString(),
      inputMicrofenPerMillion: 10, outputMicrofenPerMillion: 20,
      maxCostMicrofen: 100, maxRequests: 2, maxPromptTokens: 1000, maxCompletionTokens: 100 }),
  } });
  // Synthetic operator policy in this private DB only: no image is pulled or
  // deployed. These caps fit the approved 1 CPU / 512 MiB / 30 s staging plan.
  await prisma.platformConfig.create({ data: {
    namespace: "a1-execution", key: "docker-policy", version: 1, updatedByAdminId: "synthetic-test",
    valueJson: JSON.stringify({ schema: 1, executorSelector: "a1-broker-docker-v1",
      policyVersion: "a1-docker-policy-candidate-v1", outputPolicyVersion: "a1-output-policy-candidate-v1",
      image: `fixture.invalid/synthetic-only-not-for-deployment@sha256:${"a".repeat(64)}`,
      resources: { total_memory_mib: 512, controller_memory_mib: 64, payload_memory_mib: 448,
        total_cpu_millis: 1000, controller_cpu_millis: 100, payload_cpu_millis: 900,
        cumulative_cpu_millis: 30000, pids: 64, scratch_mib: 64, wall_seconds: 30 } }),
  } });
  auth = await import("../src/lib/auth");
  ({ POST: confirm } = await import("../src/app/api/plans/[id]/confirm/route"));
  ({ lockChatPlan: lock } = await import("../src/lib/plan/lock"));
  ({ workOneAgentRun: work } = await import("../services/biomni-worker/worker"));
  staging = await import("../src/lib/agent/runtime/input-staging");
  // REAL loopback HTTP transport; a labeled RPC refusal fixture, NOT A1.
  rpc = createServer(async (req, res) => {
    let body = ""; for await (const chunk of req) body += chunk;
    assert.equal(req.url, "/v1/approved-runs/execute");
    received.push(JSON.parse(body));
    res.writeHead(503, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "tool_call_budget_enforcement_unavailable" }));
  });
  await new Promise<void>(resolve => rpc.listen(0, "127.0.0.1", resolve));
  process.env.BIOGENIUS_A1_WORKER_URL = `http://127.0.0.1:${(rpc.address() as { port: number }).port}`;
});
after(async () => {
  setFundingFixtureResolverForTests(undefined);
  for (const key of fixtureEnvNames) {
    const previous = originalFixtureEnv[key];
    if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
  }
  if (rpc) await new Promise<void>(resolve => rpc.close(() => resolve()));
  await prisma?.$disconnect(); await rm(root, { recursive: true, force: true });
});


async function seedFundingEpoch(userId: string, projectId: string) {
  // Test-only authority; this is not evidence of a production funding epoch.
  const scopeJson = JSON.stringify({projectId,userId,version:1});
  const evidenceJson = JSON.stringify({deploymentId:"synthetic-runtime-fixture",inFlightReconciled:true,oldEntrypointsDisabled:true,verificationRecordId:"synthetic-runtime-fixture"});
  const epoch = {epochId:`fixture-${userId}`,protocol:"local-funding-origin-v1" as const,authority:"local" as const,scopeJson,evidenceJson};
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)",epoch.epochId,epoch.protocol,epoch.authority,scopeJson,evidenceJson,fundingEpochDigest(epoch),"active");
}

async function owner() {
  const id = randomUUID();
  const user = await prisma.user.create({ data: { id, phone: id, nickname: "synthetic", orgName: "test", wallet: { create: { availableFen: 100_000_000 } } } });
  const project = await prisma.project.create({ data: { userId: id, name: "synthetic" } });
  await seedFundingEpoch(id, project.id);
  const conversation = await prisma.conversation.create({ data: { userId: id, projectId: project.id, title: "test" } });
  return { user, project, conversation, token: await auth.createUserSession(id) };
}
function request(token: string, body: unknown = {}) {
  return new Request("http://localhost/api/plans/test/confirm", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
}
const sha = (buf: Buffer | string) => createHash("sha256").update(buf).digest("hex");

/* ------------------------------------------------------------------ *
 * Pure contract: selection + strict parse + fail-closed gate
 * ------------------------------------------------------------------ */

test("parse rejects client-injected fields, duplicates and wrong shapes", () => {
  const { parseStagedInputs, STAGED_INPUTS_SNAPSHOT_SCHEMA } = staging;
  const base = {
    schema: STAGED_INPUTS_SNAPSHOT_SCHEMA, runId: "run-1", ownerId: "o", projectId: "p",
    inputHash: "a".repeat(64), revision: 1,
    inputs: [{ fileId: "f1", name: "counts.tsv", sha256: "b".repeat(64), sizeBytes: 10, isolation: "contract_only" }],
  };
  assert.ok(parseStagedInputs(base));
  assert.equal(parseStagedInputs({ ...base, inputs: [{ ...base.inputs[0], hostPath: "/etc/passwd" }] }), null, "client hostPath rejected");
  assert.equal(parseStagedInputs({ ...base, inputs: [{ ...base.inputs[0], proof: true }] }), null, "proof booleans rejected");
  assert.equal(parseStagedInputs({ ...base, inputs: [{ ...base.inputs[0], mounted: true }] }), null, "mounted claims rejected");
  assert.equal(parseStagedInputs({ ...base, inputs: [{ ...base.inputs[0], isolation: "os_isolated" }] }), null, "invention of isolation words rejected");
  assert.equal(parseStagedInputs({ ...base, extra: 1 }), null, "unknown snapshot fields rejected");
  assert.equal(parseStagedInputs({ ...base, inputs: [...base.inputs, base.inputs[0]] }), null, "duplicate file id rejected");
  assert.equal(parseStagedInputs({ ...base, inputs: [{ ...base.inputs[0], sha256: "zz" }] }), null, "non-hash sha rejected");
});

test("selection is strict: malformed inputFileIds never silently skipped", () => {
  const { selectedInputFileIds, hasStagedInputs, StagedInputError } = staging;
  assert.deepEqual(selectedInputFileIds({}), []);
  assert.deepEqual(selectedInputFileIds({ inputFileIds: ["a", "b"] }), ["a", "b"]);
  assert.equal(hasStagedInputs({ inputFileIds: ["a"] }), true);
  assert.equal(hasStagedInputs({ inputFileIds: [] }), false);
  assert.equal(hasStagedInputs({}), false);
  assert.throws(() => selectedInputFileIds({ inputFileIds: "not-an-array" }), (e: unknown) => e instanceof StagedInputError && e.code === "input_staging_invalid_id");
  assert.throws(() => selectedInputFileIds({ inputFileIds: [1] }), (e: unknown) => e instanceof StagedInputError && e.code === "input_staging_invalid_id");
});

test("approveStagedInputsOrThrow refuses every non-empty snapshot (no verified Linux mount)", async () => {
  const { approveStagedInputsOrThrow, StagedInputError } = staging;
  const empty = { schema: 1 as const, runId: "r", ownerId: "o", projectId: "p", inputHash: "a".repeat(64), revision: 1, inputs: [] };
  await approveStagedInputsOrThrow(empty); // empty staging always passes
  assert.throws(
    () => approveStagedInputsOrThrow({ ...empty, inputs: [{ fileId: "f1", name: "x", sha256: "b".repeat(64), sizeBytes: 1, isolation: "contract_only" }] }),
    (e: unknown) => e instanceof StagedInputError && e.code === "input_staging_adapter_unavailable",
  );
  const single = { ...empty, inputs: [{ fileId: "f1", name: "x", sha256: "b".repeat(64), sizeBytes: 1, isolation: "contract_only" as const }] };
  assert.doesNotThrow(() => approveStagedInputsOrThrow(single, "reviewed-inline-sandbox-v1"));
  assert.throws(() => approveStagedInputsOrThrow({ ...single, inputs: [...single.inputs, ...single.inputs] }, "reviewed-inline-sandbox-v1"));
});

/* ------------------------------------------------------------------ *
 * Real-byte staging (temp blobs root, real DB rows)
 * ------------------------------------------------------------------ */

async function seedFile(userId: string, projectId: string, name: string, content: Buffer, blobsRoot: string) {
  const rel = `${userId}/${projectId}/in/${name}`;
  const full = join(blobsRoot, rel);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content);
  const file = await prisma.projectFile.create({ data: { projectId, kind: "input", name, relPath: rel, size: BigInt(content.length), sha256: sha(content) } });
  return { file, full, content };
}

test("staging verifies real bytes and produces an identity-only snapshot (no host paths)", async (t) => {
  const f = await owner();
  const blobs = mkdtempSync(join(tmpdir(), "wb5s-blobs-"));
  t.after(() => rm(blobs, { recursive: true, force: true }));
  const { file, content } = await seedFile(f.user.id, f.project.id, "counts.tsv", Buffer.from("gene\tctrl\ntp53\t12\n"), blobs);
  const result = await staging.stageApprovedInputs({
    runId: "run-1", ownerId: f.user.id, projectId: f.project.id, inputHash: "a".repeat(64), revision: 1,
    params: { inputFileIds: [file.id] }, blobsRoot: blobs,
  });
  assert.equal(result.snapshot.inputs.length, 1);
  const entry = result.snapshot.inputs[0];
  assert.equal(entry.fileId, file.id);
  assert.equal(entry.name, "counts.tsv");
  assert.equal(entry.sha256, sha(content));
  assert.equal(entry.sizeBytes, content.length);
  assert.equal(entry.isolation, "contract_only");
  assert.equal(JSON.stringify(result.snapshot).includes(blobs), false, "host paths never enter the snapshot");
});

test("local staging writes the verified bytes and re-verifies size/hash after (read-before/read-after)", async (t) => {
  const f = await owner();
  const blobs = mkdtempSync(join(tmpdir(), "wb5s-blobs-"));
  const stagingDir = mkdtempSync(join(tmpdir(), "wb5s-stage-"));
  t.after(() => { rm(blobs, { recursive: true, force: true }); rm(stagingDir, { recursive: true, force: true }); });
  const { file, content } = await seedFile(f.user.id, f.project.id, "deg.tsv", Buffer.from("gene\tlog2fc\ntp53\t2.1\n"), blobs);
  const result = await staging.stageApprovedInputs({
    runId: "run-1", ownerId: f.user.id, projectId: f.project.id, inputHash: "a".repeat(64), revision: 1,
    params: { inputFileIds: [file.id] }, blobsRoot: blobs, stagingRoot: stagingDir,
  });
  const stagedPath = result.stagedPaths[file.id];
  assert.ok(stagedPath);
  assert.equal(readFileSync(stagedPath).equals(content), true, "staged bytes equal the approved bytes");
  // A later read of the staged copy must still match the approved hash/size.
  const staged = readFileSync(stagedPath);
  assert.equal(staged.length, content.length);
  assert.equal(sha(staged), sha(content));
});

test("staging rejects duplicate, missing, cross-owner, budget and record tampering", async (t) => {
  const f = await owner(), other = await owner();
  const blobs = mkdtempSync(join(tmpdir(), "wb5s-blobs-"));
  t.after(() => rm(blobs, { recursive: true, force: true }));
  const content = Buffer.from(">seq\nACGTACGT\n");
  const { file } = await seedFile(f.user.id, f.project.id, "seq.fa", content, blobs);
  const ctx = { runId: "run-1", ownerId: f.user.id, projectId: f.project.id, inputHash: "a".repeat(64), revision: 1, blobsRoot: blobs };

  await assert.rejects(staging.stageApprovedInputs({ ...ctx, params: { inputFileIds: [file.id, file.id] } }), (e: unknown) => e instanceof staging.StagedInputError && e.code === "input_staging_duplicate_id");
  await assert.rejects(staging.stageApprovedInputs({ ...ctx, params: { inputFileIds: ["file_gone"] } }), (e: unknown) => e instanceof staging.StagedInputError && e.code === "input_staging_missing_id");
  // Cross-owner: the id exists, but under another project.
  const foreign = await seedFile(other.user.id, other.project.id, "foreign.fa", content, blobs);
  await assert.rejects(staging.stageApprovedInputs({ ...ctx, params: { inputFileIds: [foreign.file.id] } }), (e: unknown) => e instanceof staging.StagedInputError && e.code === "input_staging_cross_owner");
  // Budget: one byte over the limit refuses.
  await assert.rejects(staging.stageApprovedInputs({ ...ctx, params: { inputFileIds: [file.id] }, maxInputBytes: content.length - 1 }), (e: unknown) => e instanceof staging.StagedInputError && e.code === "input_staging_budget_exceeded");
  // Size changed in the DB row (bytes on disk unchanged).
  await prisma.projectFile.update({ where: { id: file.id }, data: { size: BigInt(content.length + 1) } });
  await assert.rejects(staging.stageApprovedInputs({ ...ctx, params: { inputFileIds: [file.id] } }), (e: unknown) => e instanceof staging.StagedInputError && e.code === "input_staging_size_changed");
  await prisma.projectFile.update({ where: { id: file.id }, data: { size: BigInt(content.length) } });
  // Hash changed in the DB row (bytes on disk unchanged).
  await prisma.projectFile.update({ where: { id: file.id }, data: { sha256: "c".repeat(64) } });
  await assert.rejects(staging.stageApprovedInputs({ ...ctx, params: { inputFileIds: [file.id] } }), (e: unknown) => e instanceof staging.StagedInputError && e.code === "input_staging_hash_changed");
});

test("staging accepts the Worker release's shared blobs directory", async (t) => {
  const f = await owner();
  const appBlobs = join(root, "app", "blobs");
  const release = join(root, "worker-release");
  const content = Buffer.from(">seq\nACGT\n");
  const { file } = await seedFile(f.user.id, f.project.id, "seq.fa", content, appBlobs);
  await mkdir(release);
  try {
    await symlink(appBlobs, join(release, "blobs"), process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    if (["EPERM", "EACCES", "ENOTSUP"].includes((error as NodeJS.ErrnoException).code ?? "")) {
      return t.skip("directory symlinks unavailable");
    }
    throw error;
  }

  const cwd = process.cwd();
  try {
    process.chdir(release);
    const { snapshot } = await staging.stageApprovedInputs({
      runId: "run-shared-blobs", ownerId: f.user.id, projectId: f.project.id,
      inputHash: "a".repeat(64), revision: 1, params: { inputFileIds: [file.id] },
    });
    assert.deepEqual(snapshot.inputs, [{
      fileId: file.id, name: file.name, sizeBytes: content.length, sha256: sha(content), isolation: "contract_only",
    }]);
  } finally { process.chdir(cwd); }
});

test("staging refuses a symlink substitution on the source path", async (t) => {
  const f = await owner();
  const blobs = mkdtempSync(join(tmpdir(), "wb5s-blobs-"));
  t.after(() => rm(blobs, { recursive: true, force: true }));
  const outside = mkdtempSync(join(tmpdir(), "wb5s-out-"));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const content = Buffer.from(">seq\nACGT\n");
  await writeFile(join(outside, "seq.fa"), content);
  const rel = `${f.user.id}/${f.project.id}/in/seq.fa`;
  const full = join(blobs, rel);
  await mkdir(dirname(dirname(full)), { recursive: true });
  // Replace the `in` directory with a junction pointing outside.
  try {
    await symlink(outside, dirname(full), "junction");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && ["EPERM", "EACCES", "ENOTSUP"].includes(String((error as NodeJS.ErrnoException).code))) {
      assert.ok(true, "symlink creation is unavailable on this host");
      return;
    }
    throw error;
  }
  const file = await prisma.projectFile.create({ data: { projectId: f.project.id, kind: "input", name: "seq.fa", relPath: rel, size: BigInt(content.length), sha256: sha(content) } });
  await assert.rejects(
    staging.stageApprovedInputs({ runId: "run-1", ownerId: f.user.id, projectId: f.project.id, inputHash: "a".repeat(64), revision: 1, params: { inputFileIds: [file.id] }, blobsRoot: blobs }),
    (e: unknown) => e instanceof staging.StagedInputError && ["input_staging_symlink", "input_staging_path_invalid"].includes(e.code),
  );
});

test("staging refuses a hardlink substitution on the source file", async (t) => {
  const f = await owner();
  const blobs = mkdtempSync(join(tmpdir(), "wb5s-blobs-"));
  t.after(() => rm(blobs, { recursive: true, force: true }));
  const content = Buffer.from("hardlink fixture\n");
  const { file, full } = await seedFile(f.user.id, f.project.id, "linked.txt", content, blobs);
  const alias = join(blobs, "alias.txt");
  try {
    await link(full, alias);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && ["EPERM", "EACCES", "ENOTSUP"].includes(String((error as NodeJS.ErrnoException).code))) {
      assert.ok(true, "hardlink creation is unavailable on this host");
      return;
    }
    throw error;
  }
  await assert.rejects(
    staging.stageApprovedInputs({ runId: "run-1", ownerId: f.user.id, projectId: f.project.id, inputHash: "a".repeat(64), revision: 1, params: { inputFileIds: [file.id] }, blobsRoot: blobs }),
    (e: unknown) => e instanceof staging.StagedInputError && e.code === "input_staging_hardlink",
  );
});

/* ------------------------------------------------------------------ *
 * Worker + adapter wiring: fail-closed, never prompt-only file names
 * ------------------------------------------------------------------ */

test("an approved A1 plan with input files verifies staging then fails closed (no RPC submission, funds stay frozen)", async () => {
  const f = await owner();
  const { createA1Proposal } = await import("../src/lib/agent/runtime/a1-proposal");
  // Real bytes under the real blobs root the worker reads via blobRoot().
  const content = Buffer.from(">seq\nACGTACGTACGT\n");
  const rel = `${f.user.id}/${f.project.id}/in/seq.fa`;
  const full = join(resolve(process.cwd(), "blobs"), rel);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content);
  try {
    const file = await prisma.projectFile.create({ data: { projectId: f.project.id, kind: "input", name: "seq.fa", relPath: rel, size: BigInt(content.length), sha256: sha(content) } });
    const plan = await createA1Proposal({ userId: f.user.id, projectId: f.project.id, conversationId: f.conversation.id, pipelineId: "biogenius-v1", cpus: 1, memMb: 512, timeSec: 30, params: { goal: "Annotate my uploaded sequence", inputFileIds: [file.id] } });
    assert.equal((await confirm(request(f.token), { params: Promise.resolve({ id: plan.id }) })).status, 409, "draft must lock first");
    await lock(plan.id, f.user.id);
    const response = await confirm(request(f.token), { params: Promise.resolve({ id: plan.id }) });
    assert.equal(response.status, 200, await response.clone().text());
    const data = await response.json(); assert.equal(data.run.status, "queued");
    // Supply the preceding registration gate so this case actually exercises
    // staging. The token is synthetic, local and bound to this approved run.
    const { signRegistrationReceipt } = await import("../src/lib/agent/runtime/a1-model-registration");
    const approval = await prisma.agentModelApproval.findUniqueOrThrow({ where: { runId: data.run.id } });
    const receipt = { schemaVersion: 1 as const, runId: data.run.id,
      revisionId: approval.revisionId, policyHash: approval.policyHash,
      model: "synthetic-model", configVersion: 1, receiptId: randomUUID(),
      issuedAt: new Date(Date.now() - 1000).toISOString(),
      validUntil: new Date(Date.now() + 600_000).toISOString() };
    const secret = "synthetic-staging-receipt-secret-not-a-credential";
    await prisma.agentModelRegistrationReceipt.create({ data: {
      runId: receipt.runId, revisionId: receipt.revisionId, policyHash: receipt.policyHash,
      model: receipt.model, configVersion: receipt.configVersion, receiptId: receipt.receiptId,
      receiptToken: signRegistrationReceipt(receipt, secret), payloadJson: JSON.stringify(receipt),
      issuedAt: new Date(receipt.issuedAt), validUntil: new Date(receipt.validUntil),
    } });
    const keys = ["BIOGENIUS_A1_MODEL_REGISTRATION_SECRET", "BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS", "BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL", "BIOGENIUS_A1_DATA_POLICY", "BIOGENIUS_A1_MODEL_CLOSE"] as const;
    const frozenBefore = (await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.user.id } })).frozenFen;
    const saved = keys.map(key => process.env[key]);
    try {
      process.env[keys[0]] = secret;
      process.env[keys[1]] = "unrelated-synthetic-revocation";
      delete process.env[keys[2]];
      delete process.env[keys[3]];
      process.env[keys[4]] = "0";
      await work();
    } finally {
      keys.forEach((key, i) => { if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i]; });
    }
    assert.equal(received.length, 0, "staging fails closed before any RPC submission");
    const ended = await prisma.agentRun.findUniqueOrThrow({ where: { id: data.run.id } });
    assert.equal(ended.status, "failed");
    assert.equal(ended.errorCode, "input_staging_adapter_unavailable");
    // A local prestart fence is not financial no-effect proof (worker.ts keeps
    // the close path closed), so the freeze must survive until the terminal
    // billing reconciler obtains trusted evidence.
    assert.equal(ended.billingSettledAt, null);
    assert.ok(await prisma.agentRunEvent.findFirst({ where: { runId: data.run.id, type: "billing_close_pending" } }));
    assert.equal(
      (await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.user.id } })).frozenFen,
      frozenBefore,
      "a prestart refusal must not release funds without financial no-effect proof",
    );
  } finally {
    await rm(join(resolve(process.cwd(), "blobs"), f.user.id), { recursive: true, force: true }).catch(() => undefined);
  }
});

for (const scenario of ["no-grant", "historical", "event-failure"] as const) test(scenario === "historical" ? "a historical grant keeps a fenced staging failure execution unknown" : scenario === "event-failure" ? "a failed fence terminal event rolls back and preserves unknown funds" : "a reserved model receipt without no-effect proof keeps staging failure funds frozen", async () => {
  const existingGrant = scenario === "historical";
  const eventFailure = scenario === "event-failure";
  received.length = 0;
  const f = await owner();
  const { createA1Proposal } = await import("../src/lib/agent/runtime/a1-proposal");
  // Real bytes under the real blobs root the worker reads via blobRoot().
  const content = Buffer.from(">seq\nACGTACGTACGT\n");
  const rel = `${f.user.id}/${f.project.id}/in/seq.fa`;
  const full = join(resolve(process.cwd(), "blobs"), rel);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content);
  try {
    const file = await prisma.projectFile.create({ data: { projectId: f.project.id, kind: "input", name: "seq.fa", relPath: rel, size: BigInt(content.length), sha256: sha(content) } });
    const plan = await createA1Proposal({ userId: f.user.id, projectId: f.project.id, conversationId: f.conversation.id, pipelineId: "biogenius-v1", cpus: 1, memMb: 512, timeSec: 30, params: { goal: "Annotate my uploaded sequence", inputFileIds: [file.id] } });
    assert.equal((await confirm(request(f.token), { params: Promise.resolve({ id: plan.id }) })).status, 409, "draft must lock first");
    await lock(plan.id, f.user.id);
    const response = await confirm(request(f.token), { params: Promise.resolve({ id: plan.id }) });
    assert.equal(response.status, 200, await response.clone().text());
    const data = await response.json(); assert.equal(data.run.status, "queued");
    // Supply the preceding registration gate so this case actually exercises
    // staging. The token is synthetic, local and bound to this approved run.
    const { signRegistrationReceipt } = await import("../src/lib/agent/runtime/a1-model-registration");
    const approval = await prisma.agentModelApproval.findUniqueOrThrow({ where: { runId: data.run.id } });
    const receipt = { schemaVersion: 1 as const, runId: data.run.id,
      revisionId: approval.revisionId, policyHash: approval.policyHash,
      model: "synthetic-model", configVersion: 1, receiptId: randomUUID(),
      issuedAt: new Date(Date.now() - 1000).toISOString(),
      validUntil: new Date(Date.now() + 600_000).toISOString() };
    const secret = "synthetic-staging-receipt-secret-not-a-credential";
    await prisma.agentModelRegistrationReceipt.create({ data: {
      runId: receipt.runId, revisionId: receipt.revisionId, policyHash: receipt.policyHash,
      model: receipt.model, configVersion: receipt.configVersion, receiptId: receipt.receiptId,
      receiptToken: signRegistrationReceipt(receipt, secret), payloadJson: JSON.stringify(receipt),
      issuedAt: new Date(receipt.issuedAt), validUntil: new Date(receipt.validUntil),
    } });
    if (existingGrant) {
      await prisma.$executeRawUnsafe(`INSERT INTO AgentExecutionGrant
        (runId,revisionId,userId,projectId,approvedContentDigest,manifestJson,dispatchId,nodeLeaseHash,state)
        VALUES (?,?,?,?,?,?,?,?, 'issued')`,data.run.id,approval.revisionId,f.user.id,f.project.id,"a".repeat(64),"{}","b".repeat(64),"c".repeat(64));
    }
    const keys = ["BIOGENIUS_A1_MODEL_REGISTRATION_SECRET", "BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS", "BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL", "BIOGENIUS_A1_DATA_POLICY", "BIOGENIUS_A1_MODEL_CLOSE"] as const;
    const saved = keys.map(key => process.env[key]);
    const beforeRun = await prisma.agentRun.findUniqueOrThrow({ where: { id: data.run.id } });
    const beforeBill = await prisma.taskBill.findFirstOrThrow({ where: { jobId: beforeRun.billingJobId! } });
    const beforeWallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.user.id } });
    const beforeLedger = await prisma.walletLedger.findMany({ where: { billId: beforeBill.id }, orderBy: { id: "asc" } });
    if (eventFailure) await prisma.$executeRawUnsafe("CREATE TRIGGER TestPrestartEventFailure BEFORE INSERT ON AgentRunEvent WHEN NEW.type='billing_close_pending' BEGIN SELECT RAISE(ABORT,'injected_event_failure'); END");
    try {
      process.env[keys[0]] = secret;
      process.env[keys[1]] = "unrelated-synthetic-revocation";
      delete process.env[keys[2]];
      delete process.env[keys[3]];
      process.env[keys[4]] = "0";
      await work();
    } finally {
      if (eventFailure) await prisma.$executeRawUnsafe("DROP TRIGGER TestPrestartEventFailure");
      keys.forEach((key, i) => { if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i]; });
    }
    assert.equal(received.length, 0, "staging fails closed before any RPC submission");
    const ended = await prisma.agentRun.findUniqueOrThrow({ where: { id: data.run.id } });
    assert.equal(ended.status, existingGrant || eventFailure ? "execution_unknown" : "failed");
    assert.equal(ended.errorCode, existingGrant || eventFailure ? "execution_outcome_unknown" : "input_staging_adapter_unavailable");
    if (existingGrant || eventFailure) assert.equal(ended.endedAt, null);
    assert.equal(ended.billingSettledAt, null);
    const bill = await prisma.taskBill.findFirstOrThrow({ where: { jobId: ended.billingJobId! } });
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.user.id } });
    assert.deepEqual(wallet, beforeWallet, "no wallet fields change");
    assert.deepEqual(bill, beforeBill, "no bill fields change");
    assert.deepEqual(await prisma.walletLedger.findMany({ where: { billId: bill.id }, orderBy: { id: "asc" } }), beforeLedger, "no ledger mutations");
    assert.equal(bill.status, "running");
    assert.equal(bill.actualFen, 0, "zero is an unsettled placeholder, not a refund proof");
    assert.equal(wallet.frozenFen, bill.frozenFen);
    assert.ok(wallet.frozenFen > 0);
    assert.equal(await prisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } }), 0);
    const reserved = await prisma.agentModelRegistrationReceipt.findFirstOrThrow({ where: { runId: ended.id } });
    assert.equal(reserved.status, eventFailure ? "reserved" : "revoked");
    assert.ok(reserved.consumedAt, "prior claim is retained; local revocation is not global no-effect proof");
    const fences = await prisma.$queryRawUnsafe<Array<{inventoryJson:string}>>("SELECT inventoryJson FROM RuntimePrestartFailureFence WHERE runId=?", ended.id);
    assert.equal(fences.length, eventFailure ? 0 : 1);
    const inventory = eventFailure ? null : JSON.parse(fences[0].inventoryJson);
    if (inventory) {
      assert.equal(inventory.receipts[0].status, "reserved");
      assert.equal(inventory.externalHighWater, "unknown");
      assert.equal(inventory.financialEvidence, false);
    }
    const grants = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>("SELECT COUNT(*) AS n FROM AgentExecutionGrant WHERE runId=?", ended.id);
    const provenance = await prisma.$queryRawUnsafe<Array<{ state: string }>>("SELECT state FROM RuntimeExecutionProvenance WHERE runId=?", ended.id);
    assert.equal(Number(grants[0].n), existingGrant ? 1 : 0, "local absence of a grant is not global no-effect proof");
    if (inventory) assert.equal(inventory.grants.length, existingGrant ? 1 : 0);
    if (existingGrant) {
      assert.equal(inventory.grants[0].state, "issued", "inventory retains pre-fence grant state");
      const post = await prisma.$queryRawUnsafe<Array<{state:string;cancelPending:number}>>("SELECT state,cancelPending FROM AgentExecutionGrant WHERE runId=?", ended.id);
      assert.equal(post[0].state, "terminal");
      assert.equal(Number(post[0].cancelPending), 1);
    }
    assert.equal(provenance[0]?.state, "pristine");
    const pending = await prisma.agentRunEvent.findFirst({ where: { runId: ended.id, type: "billing_close_pending" } });
    if (eventFailure) assert.equal(pending, null); else assert.equal(JSON.parse(pending!.payloadJson).reason, "close_evidence_missing");
    const proof = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>("SELECT COUNT(*) AS n FROM RuntimeBillingCloseEvidence WHERE runId=?", ended.id);
    assert.equal(Number(proof[0].n), 0);
    const intents = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>("SELECT COUNT(*) AS n FROM RuntimeBillingCloseIntent WHERE runId=?", ended.id);
    assert.equal(Number(intents[0].n), 0);

  } finally {
    await rm(join(resolve(process.cwd(), "blobs"), f.user.id), { recursive: true, force: true }).catch(() => undefined);
  }
});

test("adapter refuses staged inputs before RPC until the real consumer exists", async () => {
  const { executeApprovedPlan } = await import("../services/biomni-worker/adapter");
  const stagedInputs = {
    schema: 1 as const, runId: "run-x", ownerId: "u", projectId: "p", inputHash: "a".repeat(64), revision: 1,
    inputs: [{ fileId: "f1", name: "counts.tsv", sha256: "b".repeat(64), sizeBytes: 10, isolation: "contract_only" as const }],
  };
  const base = {
    runId: "run-x", inputHash: "a".repeat(64), revision: 1,
    budget: { cpuSeconds: 1, memoryMb: 1, maxToolCalls: 1 },
    userId: "u", projectId: "p", signal: new AbortController().signal,
    onEvent: async () => undefined,
    stagedInputs,
  };
  // In-process reviewed/native paths with staged inputs → refused (real bytes
  // can only travel to the isolated worker).
  await assert.rejects(executeApprovedPlan({ ...base, plan: { params: { execution: "reviewed-upstream-tool" } } }), /staged_inputs_require_isolated_worker/);
  await assert.rejects(executeApprovedPlan({ ...base, plan: { params: { execution: "native", biomniTool: "whatever" } } }), /staged_inputs_require_isolated_worker/);
  // execution:a1 with a native tool sneaking through the string check → refused.
  await assert.rejects(executeApprovedPlan({ ...base, plan: { biomniTool: "native.tool", params: { execution: "a1" } } }), /staged_inputs_require_isolated_worker/);
  // The remote RPC contract does not consume these bytes yet. The adapter
  // must refuse even if a caller bypasses the worker's staging guard.
  received.length = 0;
  await assert.rejects(
    executeApprovedPlan({ ...base, plan: { params: { execution: "a1", goal: "run it" } } }),
    /input_staging_adapter_unavailable/,
  );
  assert.equal(received.length, 0);
});

test("selected reviewed sandbox sends verified DNA bytes and never falls back to local Python", async (t) => {
  const { executeApprovedPlan } = await import("../services/biomni-worker/adapter");
  const f = await owner();
  const blobs = resolve("blobs");
  const upload = await seedFile(f.user.id, f.project.id, "sandbox.fasta", Buffer.from(">synthetic\nGAATTC\n"), blobs);
  const savedPolicy = process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY;
  const savedPython = process.env.BIOGENIUS_BIOMNI_TOOL_PYTHON;
  process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = "bwrap-cgroup-v2-deny-v1";
  delete process.env.BIOGENIUS_BIOMNI_TOOL_PYTHON;
  t.after(async () => {
    if (savedPolicy === undefined) delete process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY; else process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = savedPolicy;
    if (savedPython === undefined) delete process.env.BIOGENIUS_BIOMNI_TOOL_PYTHON; else process.env.BIOGENIUS_BIOMNI_TOOL_PYTHON = savedPython;
    const ownRoot = join(blobs, f.user.id);
    assert.ok(ownRoot.startsWith(blobs + require("node:path").sep));
    await rm(ownRoot, { recursive: true, force: true });
  });
  const snapshot = {
    schema: 1 as const, runId: "sandbox-reviewed-run", ownerId: f.user.id, projectId: f.project.id,
    inputHash: "a".repeat(64), revision: 1,
    inputs: [{ fileId: upload.file.id, name: "sandbox.fasta", sha256: sha(upload.content), sizeBytes: upload.content.length, isolation: "contract_only" as const }],
  };
  const input = {
    runId: snapshot.runId, inputHash: snapshot.inputHash, revision: 1,
    budget: { cpuSeconds: 2, memoryMb: 64, maxToolCalls: 1 }, userId: f.user.id, projectId: f.project.id,
    signal: new AbortController().signal, onEvent: async () => undefined, stagedInputs: snapshot,
    plan: { params: { execution: "reviewed-upstream-tool", reviewedTool: "find_restriction_sites", inputFileIds: [upload.file.id], biomniArgs: { enzymes: ["EcoRI"], is_circular: false } } },
  };
  received.length = 0;
  const events: Array<{ type: string; payload: unknown }> = [];
  await assert.rejects(executeApprovedPlan({ ...input, onEvent: async (type, payload) => { events.push({ type, payload }); } }), /a1_execution_outcome_unknown/);
  assert.equal(received.length, 1, "only the labeled remote refusal fixture was called");
  assert.equal(received[0].plan.params.biomniArgs.dna_sequence, "GAATTC");
  assert.equal("stagedInputs" in received[0], false);
  assert.equal(JSON.stringify(received[0]).includes(blobs), false);
  const receipt = events.find(event => event.type === "reviewed_remote_dispatch")?.payload as Record<string, unknown>;
  assert.equal(receipt.fileId, upload.file.id);
  assert.equal(receipt.fileSha256, sha(upload.content));
  assert.equal(typeof receipt.requestDigest, "string");
  assert.equal(JSON.stringify(receipt).includes("GAATTC"), false, "durable receipt must not persist sequence data");
  received.length = 0;
  await assert.rejects(executeApprovedPlan({ ...input, stagedInputs: { ...snapshot, inputHash: "b".repeat(64) } }), /sandbox_input_snapshot_mismatch/);
  assert.equal(received.length, 0);
  await assert.rejects(executeApprovedPlan({ ...input, stagedInputs: undefined }), /sandbox_input_snapshot_required/);
  process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = "unknown-policy";
  await assert.rejects(executeApprovedPlan({ ...input, stagedInputs: undefined }), /reviewed_sandbox_policy_invalid/);
  assert.equal(received.length, 0);
});
