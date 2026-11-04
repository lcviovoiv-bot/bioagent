// OPT-IN live acceptance for the private Airway → approved A1 → R workflow.
// It requires an independently prepared loopback tunnel and a protected token
// file. This test never starts, configures, or mocks the provider/R endpoint.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AIRWAY_LOCK, AIRWAY_SAMPLES, validateAirwayCounts, validateAirwayMetadata } from "../src/lib/agent/airway-freeze";
import { assertAirwaySignificantGeneSetMatchesResults } from "./helpers/airway-significance";

const repoRoot = process.cwd();
const testRoot = mkdtempSync(join(tmpdir(), "biogenius-live-airway-a1-"));
const dbFile = join(testRoot, "private-runtime.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const outputNames = ["airway_results.tsv", "airway_significant.tsv", "airway_pca.tsv", "airway_session.txt"] as const;
const previousEnv = new Map<string, string | undefined>();
const envKeys = ["DATABASE_URL", "BIOGENIUS_A1_WORKER_URL", "BIOGENIUS_A1_WORKER_TOKEN", "BIOGENIUS_A1_DATA_POLICY", "BIOGENIUS_ARTIFACT_ROOT", "PRISMA_SCHEMA_ENGINE_BINARY", "PRISMA_QUERY_ENGINE_LIBRARY"];
const evidenceRoot = process.env.BIOGENIUS_SCIENTIFIC_EVIDENCE_DIR?.trim() || undefined;
for (const key of envKeys) previousEnv.set(key, process.env[key]);

if (
  process.env.BIOGENIUS_LIVE_SCIENTIFIC_A1_ACCEPTANCE !== "1" ||
  process.env.BIOGENIUS_A1_WORKER_URL !== "http://127.0.0.1:18796" ||
  !process.env.BIOGENIUS_ACCEPTANCE_TOKEN_FILE ||
  !process.env.BIOGENIUS_AIRWAY_INPUT_DIR
) throw new Error("explicit_private_scientific_acceptance_required");

const tokenPath = resolve(process.env.BIOGENIUS_ACCEPTANCE_TOKEN_FILE);
const tokenStat = lstatSync(tokenPath);
assert.ok(tokenStat.isFile() && !tokenStat.isSymbolicLink(), "acceptance token must be a regular non-symlink file");
assert.equal(realpathSync(tokenPath), tokenPath, "acceptance token path must not traverse a symlink");
const workerToken = readFileSync(tokenPath, "utf8").trim();
assert.ok(workerToken.length >= 24, "acceptance token file is empty or implausibly short");

function restoreEnv(key: string) {
  const previous = previousEnv.get(key);
  if (previous === undefined) delete process.env[key];
  else process.env[key] = previous;
}

function readPrivateInput(name: "counts.tsv" | "metadata.tsv"): Buffer {
  const configuredRoot = resolve(process.env.BIOGENIUS_AIRWAY_INPUT_DIR!);
  const rootStat = lstatSync(configuredRoot);
  assert.ok(rootStat.isDirectory() && !rootStat.isSymbolicLink(), "Airway input directory must be a real directory");
  assert.equal(realpathSync(configuredRoot), configuredRoot, "Airway input directory must not traverse a symlink");
  const path = join(configuredRoot, name);
  const stat = lstatSync(path);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, `${name} must be a regular, non-linked file`);
  assert.equal(realpathSync(path), path, `${name} must not traverse a symlink`);
  return readFileSync(path);
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

type EvidenceReceipt = {
  schema: 1;
  runId: string;
  inputHashes: Array<{ name: string; fileId: string; sha256: string; sizeBytes: number }>;
  artifactHashes: Array<{ name: string; sha256: string; sizeBytes: number }>;
  approvedBudget: { cpuSeconds: number; memoryMb: number; maxToolCalls: number; maxCostFen: number } | null;
  /** App-side tool invocation records, when present; provider request count is not exposed by this API. */
  actualToolCalls: { source: "AgentToolInvocation"; count: number; providerRequests: number | null } | null;
  workflowMetadata: Record<string, unknown>;
  errorCode?: string;
};

let evidenceRunDir: string | undefined;
let evidenceReceipt: EvidenceReceipt | undefined;

function verifyEvidenceRoot(): string {
  assert.ok(evidenceRoot, "evidence root is optional");
  assert.ok(resolve(evidenceRoot) === evidenceRoot, "BIOGENIUS_SCIENTIFIC_EVIDENCE_DIR must be absolute and normalized");
  const stat = lstatSync(evidenceRoot);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), "evidence root must be an existing real directory");
  assert.equal(realpathSync(evidenceRoot), evidenceRoot, "evidence root must not traverse a symlink");
  return evidenceRoot;
}

function beginEvidence(runId: string, inputs: EvidenceReceipt["inputHashes"], budget: EvidenceReceipt["approvedBudget"]) {
  if (!evidenceRoot) return;
  const root = verifyEvidenceRoot();
  evidenceRunDir = join(root, runId);
  // Exclusive mkdir is the no-overwrite boundary; never reuse a prior run's evidence.
  mkdirSync(evidenceRunDir, { mode: 0o700 });
  chmodSync(evidenceRunDir, 0o700);
  evidenceReceipt = {
    schema: 1,
    runId,
    inputHashes: inputs,
    artifactHashes: [],
    approvedBudget: budget,
    actualToolCalls: null,
    workflowMetadata: { state: "run_created" },
  };
  persistEvidenceReceipt();
}

function persistEvidenceArtifact(name: string, bytes: Buffer, digest: string) {
  if (!evidenceRunDir || !evidenceReceipt) return;
  assert.ok(outputNames.includes(name as (typeof outputNames)[number]), "refuse to persist an unapproved artifact name");
  const path = join(evidenceRunDir, name);
  writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
  chmodSync(path, 0o600);
  evidenceReceipt.artifactHashes = [...evidenceReceipt.artifactHashes.filter((entry) => entry.name !== name), { name, sha256: digest, sizeBytes: bytes.byteLength }];
  persistEvidenceReceipt();
}

function persistEvidenceReceipt() {
  if (!evidenceRunDir || !evidenceReceipt) return;
  const receiptPath = join(evidenceRunDir, "receipt.json");
  const tempPath = join(evidenceRunDir, `.receipt-${randomUUID()}.tmp`);
  writeFileSync(tempPath, `${JSON.stringify(evidenceReceipt, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  chmodSync(tempPath, 0o600);
  renameSync(tempPath, receiptPath);
  chmodSync(receiptPath, 0o600);
}

function safeFailureCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string" && /^[A-Za-z0-9_.-]{1,120}$/.test((error as { code: string }).code)) return (error as { code: string }).code;
  if (error instanceof Error && /^[A-Za-z0-9_.-]{1,120}$/.test(error.message)) return error.message;
  return "acceptance_failed";
}

function tsv(text: string): string[][] {
  return text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.length > 0).map((line) => line.split("\t"));
}

function checkAirwayInputs(counts: Buffer, metadata: Buffer) {
  const countsText = counts.toString("utf8");
  const metadataText = metadata.toString("utf8");
  const countsRows = tsv(countsText);
  const metadataRows = tsv(metadataText);
  assert.equal(countsRows.length, AIRWAY_LOCK.nGenes + 1, "input must contain the complete frozen gene matrix");
  assert.equal(metadataRows.length, AIRWAY_LOCK.nSamples + 1, "input must contain all eight samples");
  const countHeader = countsRows[0];
  assert.equal(countHeader[0], "gene_id");
  assert.deepEqual(new Set(countHeader.slice(1)), new Set(AIRWAY_SAMPLES.map((sample) => sample.run)));
  assert.equal(validateAirwayCounts(countsText.replace(/\t/g, ",")), null, "counts input must match the frozen Airway v2 shape");
  assert.equal(validateAirwayMetadata(metadataText.replace(/\t/g, ",")), null, "metadata must match the frozen paired sample design");
  const expectedGenes = new Set(countsRows.slice(1).map((row) => row[0]));
  assert.equal(expectedGenes.size, AIRWAY_LOCK.nGenes, "input gene identifiers must be unique");
  return { expectedGenes, sampleIds: AIRWAY_SAMPLES.map((sample) => sample.run) };
}

let disconnectDb: (() => Promise<void>) | undefined;
let uploadOwnerId: string | undefined;
let uploadFileIds: string[] = [];
let testCwd: string | undefined;

before(async () => {
  process.env.DATABASE_URL = dbUrl;
  process.env.BIOGENIUS_A1_WORKER_URL = "http://127.0.0.1:18796";
  process.env.BIOGENIUS_A1_WORKER_TOKEN = workerToken;
  process.env.BIOGENIUS_A1_DATA_POLICY = "sealed-inputs-artifacts-v1";
  process.env.BIOGENIUS_ARTIFACT_ROOT = join(testRoot, "artifacts");

  // All upload blobs and artifacts resolve from cwd. Moving only this child
  // process makes them private to the same disposable directory as SQLite.
  testCwd = process.cwd();
  process.chdir(testRoot);
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [join(repoRoot, "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--schema", join(repoRoot, "prisma/schema.prisma")], {
    cwd: repoRoot,
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });
});

after(async () => {
  if (uploadOwnerId && uploadFileIds.length) {
    const { deleteProjectFile } = await import("../src/lib/uploads/session");
    for (const fileId of uploadFileIds) await deleteProjectFile({ userId: uploadOwnerId, fileId }).catch(() => undefined);
  }
  await disconnectDb?.().catch(() => undefined);
  if (testCwd) process.chdir(testCwd);
  await rm(testRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  await rm(`${dbFile}-journal`, { force: true });
  for (const key of envKeys) restoreEnv(key);
  // The token contents are deliberately not included in output, errors, or artifacts.
});

test("LIVE: full Airway input, approved scientific A1, immutable artifacts and one wallet settlement", async () => {
  try {
  const countsBytes = readPrivateInput("counts.tsv");
  const metadataBytes = readPrivateInput("metadata.tsv");
  const { expectedGenes, sampleIds } = checkAirwayInputs(countsBytes, metadataBytes);

  const [db, auth, uploadApi, createPlan, lockPlan, createRun, approvePlan, worker, downloadArtifact] = await Promise.all([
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
  const { prisma } = db;
  disconnectDb = () => prisma.$disconnect();

  const identity = randomUUID();
  const userId = `live-airway-${identity}`;
  uploadOwnerId = userId;
  const user = await prisma.user.create({
    data: {
      id: userId,
      nickname: "private live Airway acceptance",
      orgName: "private acceptance",
      phone: `139${identity.replaceAll("-", "").slice(0, 8)}21`,
      wallet: { create: { availableFen: 100_000, frozenFen: 0 } },
    },
  });
  const userToken = await auth.createUserSession(user.id);
  assert.ok(userToken, "private SQLite session token must be created");
  const otherUserId = `live-airway-other-${identity}`;
  await prisma.user.create({ data: { id: otherUserId, nickname: "private acceptance other user", orgName: "private acceptance", phone: `138${identity.replaceAll("-", "").slice(0, 8)}21` } });
  const otherUserToken = await auth.createUserSession(otherUserId);

  const uploaded: Array<{ name: string; bytes: Buffer; sha256: string; fileId: string; projectId: string }> = [];
  for (const item of [
    { name: "counts.tsv", bytes: countsBytes },
    { name: "metadata.tsv", bytes: metadataBytes },
  ]) {
    const form = new FormData();
    form.append("file", new File([item.bytes], item.name, { type: "text/tab-separated-values" }));
    form.append("preserveBytes", "1");
    const response = await uploadApi.POST(new Request("http://localhost/api/files", { method: "POST", headers: { "x-auth-token": userToken }, body: form }));
    assert.equal(response.status, 200, await response.clone().text());
    const body = await response.json() as { file: { id: string; projectId: string; sha256: string; name: string } };
    assert.equal(body.file.sha256, sha256(item.bytes), `${item.name} upload must preserve exact source bytes`);
    assert.equal(body.file.name, item.name);
    uploadFileIds.push(body.file.id);
    uploaded.push({ ...item, sha256: body.file.sha256, fileId: body.file.id, projectId: body.file.projectId });
  }
  assert.equal(uploaded[0].projectId, uploaded[1].projectId);
  const projectId = uploaded[0].projectId;

  const goal = [
    `Use only these approved files: counts TSV at /inputs/f_${uploaded.find((file) => file.name === "counts.tsv")!.fileId}; metadata TSV at /inputs/f_${uploaded.find((file) => file.name === "metadata.tsv")!.fileId}.`,
    "Analyze the complete supplied Airway matrix: retain all 63,677 genes in the full results table; do not filter genes or samples.",
    "The R runtime and its packages were independently preflighted. Begin with one self-contained #!R execution block that verifies the inputs and runs the full analysis; avoid separate exploratory Bash rounds. R sessions are per execution block, so keep the full R pipeline together. Report the observed result after the output files exist.",
    "Use paired DESeq2 Wald differential analysis with design ~ cell + dex, untrt reference and trt versus untrt contrast; use apeglm-shrunken log2 fold changes for the significance subset with padj < 0.05 and absolute shrunken log2FC > 1. Use rlog for the eight-sample PCA.",
    "Metadata columns are sample/group/celltype. Map control to untrt and treated to trt, with untrt the factor reference; cell is the paired celltype factor. Use Wald results with alpha=0.05 for baseMean/stat/pvalue/padj, and apeglm shrinkage of coefficient dex_trt_vs_untrt for log2FoldChange/lfcSE only. Retain NA rows. Use rlog with blind=FALSE and PCA on the transposed rlog assay. Execute real R in an <execute> block starting with #!R; save files in /work.",
    "Write exactly airway_results.tsv (all genes with gene_id, baseMean, log2FoldChange, lfcSE, stat, pvalue, padj), airway_significant.tsv (data-derived subset with the same columns), airway_pca.tsv (one row per approved sample), and airway_session.txt (R, DESeq2, apeglm and execution session details). Do not claim a predetermined number of significant genes or a predetermined PCA separation.",
    "Use at most three provider requests; stop if that limit is reached. Do not install packages, access network resources, read unapproved files, or disclose unrelated data.",
  ].join("\n");
  const draftResponse = await createPlan.POST(new Request("http://localhost/api/plans", {
    method: "POST",
    headers: { "x-auth-token": userToken, "content-type": "application/json" },
    body: JSON.stringify({
      pipelineId: "biogenius-v1",
      sampleCount: AIRWAY_LOCK.nSamples,
      cpus: 1,
      memMb: 1280,
      timeSec: 600,
      params: {
        execution: "a1",
        goal,
        inputFileIds: uploaded.map((file) => file.fileId),
        outputFiles: [...outputNames],
      },
    }),
  }));
  assert.equal(draftResponse.status, 200, await draftResponse.clone().text());
  const draft = await draftResponse.json() as { plan: { id: string; status: string; cpus: number; memMb: number; timeSec: number; estimateFen: number } };
  assert.equal(draft.plan.status, "draft");
  assert.equal(draft.plan.cpus, 1);
  assert.equal(draft.plan.memMb, 1280);
  assert.equal(draft.plan.timeSec, 600);

  const lockResponse = await lockPlan.POST(new Request(`http://localhost/api/plans/${draft.plan.id}/lock`, { method: "POST", headers: { "x-auth-token": userToken } }), { params: Promise.resolve({ id: draft.plan.id }) });
  assert.equal(lockResponse.status, 200, await lockResponse.clone().text());
  const locked = (await lockResponse.json() as { plan: { id: string; status: string } }).plan;
  assert.equal(locked.status, "locked");

  const idempotencyKey = `live-airway-${identity}-run`;
  const createResponse = await createRun.POST(new Request("http://localhost/api/agent-runs", {
    method: "POST",
    headers: { "x-auth-token": userToken, "content-type": "application/json" },
    body: JSON.stringify({ projectId, planId: locked.id, idempotencyKey }),
  }));
  assert.equal(createResponse.status, 201, await createResponse.clone().text());
  const created = await createResponse.json() as {
    run: { id: string; inputHash: string; status: string };
    planRevision: { budget: { cpuSeconds: number; memoryMb: number; maxToolCalls: number; maxCostFen: number } };
  };
  assert.equal(created.run.status, "waiting_for_approval");
  const replay = await createRun.POST(new Request("http://localhost/api/agent-runs", {
    method: "POST",
    headers: { "x-auth-token": userToken, "content-type": "application/json" },
    body: JSON.stringify({ projectId, planId: locked.id, idempotencyKey }),
  }));
  assert.equal(replay.status, 200, await replay.clone().text());
  const replayBody = await replay.json() as { idempotentReplay: boolean; run: { id: string } };
  assert.equal(replayBody.idempotentReplay, true);
  assert.equal(replayBody.run.id, created.run.id, "replay must not create a second execution");
  beginEvidence(created.run.id, uploaded.map((file) => ({ name: file.name, fileId: file.fileId, sha256: file.sha256, sizeBytes: file.bytes.byteLength })), created.planRevision.budget);
  if (evidenceReceipt) {
    evidenceReceipt.workflowMetadata = { state: "awaiting_approval", projectId, planId: locked.id, revision: 1, inputHash: created.run.inputHash };
    persistEvidenceReceipt();
  }
  assert.equal(created.planRevision.budget.cpuSeconds, 600);
  assert.equal(created.planRevision.budget.memoryMb, 1280);
  assert.equal(created.planRevision.budget.maxToolCalls, 12, "record the platform-issued approval cap faithfully");
  assert.ok(Number.isSafeInteger(created.planRevision.budget.maxCostFen));
  assert.ok(created.planRevision.budget.maxCostFen <= 1500, `server-priced business ceiling ${created.planRevision.budget.maxCostFen} fen exceeds this private acceptance cap`);

  const wrongOwnerApproval = await approvePlan.POST(new Request("http://localhost/approve", {
    method: "POST",
    headers: { "x-auth-token": otherUserToken, "content-type": "application/json" },
    body: JSON.stringify({ inputHash: created.run.inputHash, budget: created.planRevision.budget }),
  }), { params: Promise.resolve({ id: created.run.id, revision: "1" }) });
  assert.equal(wrongOwnerApproval.status, 404, "another user must not approve this run");
  assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: created.run.id } })).status, "waiting_for_approval");

  const approveResponse = await approvePlan.POST(new Request("http://localhost/approve", {
    method: "POST",
    headers: { "x-auth-token": userToken, "content-type": "application/json" },
    body: JSON.stringify({ inputHash: created.run.inputHash, budget: created.planRevision.budget }),
  }), { params: Promise.resolve({ id: created.run.id, revision: "1" }) });
  assert.equal(approveResponse.status, 200, await approveResponse.clone().text());
  if (evidenceReceipt) {
    evidenceReceipt.workflowMetadata = { ...evidenceReceipt.workflowMetadata, state: "approved", approvedAtObserved: new Date().toISOString() };
    persistEvidenceReceipt();
  }

  assert.equal(await worker.runAgentWorker({ once: true }), true, "one private approved run should be claimed and executed");
  const completed = await prisma.agentRun.findUniqueOrThrow({ where: { id: created.run.id } });
  assert.equal(completed.status, "completed");
  assert.ok(completed.billingJobId);
  assert.ok(completed.billingSettledAt);
  const invocationCount = await prisma.agentToolInvocation.count({ where: { runId: completed.id } });
  const runEvents = await prisma.agentRunEvent.findMany({ where: { runId: completed.id }, orderBy: { seq: "asc" }, select: { type: true, payloadJson: true } });
  // The close event carries the ledger's own usage snapshot, so provider calls
  // are bound to this run id instead of being reported as "not exposed".
  const closeEvent = [...runEvents].reverse().find((event) => event.type === "model_ledger_closed");
  let providerUsage: { calls?: unknown; committedCostMicrofen?: unknown } | null = null;
  if (closeEvent) {
    try {
      const parsed = JSON.parse(closeEvent.payloadJson) as { usage?: { calls?: unknown; committedCostMicrofen?: unknown } };
      if (parsed?.usage && Number.isSafeInteger(parsed.usage.calls)) providerUsage = parsed.usage;
    } catch {
      providerUsage = null;
    }
  }
  const providerCalls = providerUsage && Number.isSafeInteger(providerUsage.calls) ? Number(providerUsage.calls) : null;
  if (evidenceReceipt) {
    evidenceReceipt.actualToolCalls = { source: "AgentToolInvocation", count: invocationCount, providerRequests: providerCalls };
    evidenceReceipt.workflowMetadata = {
      ...evidenceReceipt.workflowMetadata,
      state: completed.status,
      billingJobId: completed.billingJobId,
      billingSettledAt: completed.billingSettledAt.toISOString(),
      runEventTypes: runEvents.map((event) => event.type),
      appToolInvocationCount: invocationCount,
      providerRequestCount: providerCalls,
      ...(providerCalls === null
        ? { providerRequestCountUnavailableReason: "model_ledger_closed event carried no usage snapshot" }
        : { providerUsage }),
    };
    persistEvidenceReceipt();
  }

  const artifacts = await prisma.agentArtifact.findMany({ where: { runId: completed.id }, orderBy: { name: "asc" } });
  assert.deepEqual(artifacts.map((artifact) => artifact.name).sort(), [...outputNames].sort());
  const noSession = await downloadArtifact.GET(new Request(`http://localhost/api/agent-runs/${completed.id}/artifacts/${artifacts[0].id}`), {
    params: Promise.resolve({ id: completed.id, artifactId: artifacts[0].id }),
  });
  assert.equal(noSession.status, 401, "artifact downloads must require user authentication");
  const wrongOwnerArtifact = await downloadArtifact.GET(new Request(`http://localhost/api/agent-runs/${completed.id}/artifacts/${artifacts[0].id}`, { headers: { "x-auth-token": otherUserToken } }), {
    params: Promise.resolve({ id: completed.id, artifactId: artifacts[0].id }),
  });
  assert.equal(wrongOwnerArtifact.status, 404, "another authenticated user must not download this artifact");

  const downloadedByName = new Map<string, Buffer>();
  for (const artifact of artifacts) {
    const response = await downloadArtifact.GET(new Request(`http://localhost/api/agent-runs/${completed.id}/artifacts/${artifact.id}`, { headers: { "x-auth-token": userToken } }), {
      params: Promise.resolve({ id: completed.id, artifactId: artifact.id }),
    });
    assert.equal(response.status, 200, `${artifact.name}: ${await response.clone().text()}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(BigInt(bytes.length), BigInt(artifact.sizeBytes));
    const downloadedHash = sha256(bytes);
    // Persist authenticated bytes before any downstream integrity assertion so
    // a failed comparison still leaves the exact received evidence available.
    persistEvidenceArtifact(artifact.name, bytes, downloadedHash);
    assert.equal(downloadedHash, artifact.sha256, `${artifact.name} downloaded bytes must match the complete artifact SHA-256`);
    downloadedByName.set(artifact.name, bytes);
  }

  const results = tsv(downloadedByName.get("airway_results.tsv")!.toString("utf8"));
  assert.deepEqual(results[0], ["gene_id", "baseMean", "log2FoldChange", "lfcSE", "stat", "pvalue", "padj"]);
  assert.equal(results.length - 1, AIRWAY_LOCK.nGenes, "complete results must retain every gene");
  const resultGenes = results.slice(1).map((row) => row[0]);
  assert.equal(new Set(resultGenes).size, AIRWAY_LOCK.nGenes, "complete results must not duplicate genes");
  assert.deepEqual(new Set(resultGenes), expectedGenes, "complete results must contain exactly the input gene identifiers");

  const significant = tsv(downloadedByName.get("airway_significant.tsv")!.toString("utf8"));
  assert.deepEqual(significant[0], results[0]);
  const resultByGene = new Map(results.slice(1).map((row) => [row[0], row]));
  const significantGenes = new Set<string>();
  for (const row of significant.slice(1)) {
    assert.equal(row.length, results[0].length);
    const gene = row[0];
    assert.ok(!significantGenes.has(gene), `significant table repeats ${gene}`);
    significantGenes.add(gene);
    const full = resultByGene.get(gene);
    assert.ok(full, `${gene} must be present in complete results`);
    assert.deepEqual(row, full, `${gene} significant row must be copied from the full result table`);
    const padj = Number(full[6]);
    const lfc = Number(full[2]);
    assert.ok(Number.isFinite(padj) && padj < 0.05 && Number.isFinite(lfc) && Math.abs(lfc) > 1, `${gene} must meet the frozen significance rule`);
  }
  assertAirwaySignificantGeneSetMatchesResults(results.slice(1), significant.slice(1));

  const pca = tsv(downloadedByName.get("airway_pca.tsv")!.toString("utf8"));
  assert.ok(pca[0].includes("sample"), "PCA table must identify sample rows");
  const sampleColumn = pca[0].indexOf("sample");
  assert.equal(pca.length - 1, AIRWAY_LOCK.nSamples);
  assert.deepEqual(new Set(pca.slice(1).map((row) => row[sampleColumn])), new Set(sampleIds));
  const sessionText = downloadedByName.get("airway_session.txt")!.toString("utf8");
  assert.ok(sessionText.length > 0);
  for (const packageName of ["R version", "DESeq2", "apeglm", "SummarizedExperiment"]) assert.ok(sessionText.includes(packageName), `session artifact must record ${packageName}`);

  const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: completed.billingJobId } });
  assert.equal(bill.status, "settled");
  const ledger = await prisma.walletLedger.findMany({ where: { billId: bill.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(ledger.map((entry) => entry.kind).sort(), ["freeze", "settle"]);
  assert.equal(await prisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } }), 1);
  const walletAfterFirstRun = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  assert.equal(walletAfterFirstRun.frozenFen, 0);

  assert.equal(await worker.runAgentWorker({ once: true }), false, "repeating the private worker must not re-execute a completed run");
  const afterRetry = await prisma.agentRun.findUniqueOrThrow({ where: { id: completed.id } });
  assert.equal(afterRetry.status, "completed");
  assert.equal(afterRetry.billingSettledAt?.getTime(), completed.billingSettledAt?.getTime());
  assert.equal(await prisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } }), 1, "repeat worker must not settle twice");
  assert.equal(await prisma.agentArtifact.count({ where: { runId: completed.id } }), outputNames.length, "repeat worker must not duplicate result artifacts");
  if (evidenceReceipt) {
    evidenceReceipt.workflowMetadata = { ...evidenceReceipt.workflowMetadata, state: "accepted", repeatWorkerExecuted: false, settlementEntries: 1, artifactCount: artifacts.length };
    persistEvidenceReceipt();
  }
  } catch (error) {
    if (evidenceReceipt) {
      evidenceReceipt.errorCode = safeFailureCode(error);
      evidenceReceipt.workflowMetadata = { ...evidenceReceipt.workflowMetadata, state: "failed" };
      try {
        const { prisma: failureDb } = await import("../src/lib/db");
        const observed = await failureDb.agentRun.findUnique({ where: { id: evidenceReceipt.runId },
          select: { status: true, errorCode: true, billingJobId: true, billingSettledAt: true } });
        evidenceReceipt.workflowMetadata.failureRuntime = observed;
        if (observed?.billingJobId) {
          const bill = await failureDb.taskBill.findUnique({ where: { jobId: observed.billingJobId }, select: { id: true, status: true } });
          evidenceReceipt.workflowMetadata.failureBill = bill;
          if (bill) evidenceReceipt.workflowMetadata.failureLedger = await failureDb.walletLedger.findMany({ where: { billId: bill.id }, select: { kind: true, amountFen: true } });
        }
      } catch { evidenceReceipt.workflowMetadata.failureObservationUnavailable = true; }
      persistEvidenceReceipt();
    }
    throw error;
  }
});
