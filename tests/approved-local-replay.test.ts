import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { mkdir, readFile, rm, writeFile, link, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, test } from "node:test";

const root = mkdtempSync(join(tmpdir(), "approved-local-replay-"));
const oldCwd = process.cwd();
const oldDatabase = process.env.DATABASE_URL;
const dbFile = join(root, "test.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
let prisma: typeof import("../src/lib/db").prisma;
let replay: typeof import("../src/lib/pipelines/approved-local-replay").replayApprovedInputLocally;
let hashPlan: typeof import("../src/lib/agent/runtime/store").hashPlanInputRecords;
let capture: typeof import("../src/lib/agent/runtime/approved-input-evidence").captureApprovedInputEvidence;
let n = 0;
const bytes = Buffer.from("value\n1\n5\n-2\n");
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const expected = hash(JSON.stringify({ nodeVersion: process.version, count: 3, sum: "4" }) + "\n");

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL }, stdio: "pipe", timeout: 120_000,
  });
  ({ prisma } = await import("../src/lib/db"));
  ({ replayApprovedInputLocally: replay } = await import("../src/lib/pipelines/approved-local-replay"));
  ({ hashPlanInputRecords: hashPlan } = await import("../src/lib/agent/runtime/store"));
  ({ captureApprovedInputEvidence: capture } = await import("../src/lib/agent/runtime/approved-input-evidence"));
  process.chdir(root);
});

after(async () => {
  await prisma?.$disconnect();
  process.chdir(oldCwd);
  if (oldDatabase === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = oldDatabase;
  await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const userId = `replay-user-${++n}`;
  await prisma.user.create({ data: { id: userId, nickname: "fixture", orgName: "fixture", phone: `replay-${n}` } });
  const project = await prisma.project.create({ data: { userId, name: "fixture" } });
  const fileId = `file-${n}`;
  const relPath = `${userId}/${project.id}/in/input.tsv`;
  const path = join(root, "blobs", relPath);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  const file = await prisma.projectFile.create({ data: { id: fileId, projectId: project.id,
    kind: "table", name: "input.tsv", relPath, size: BigInt(bytes.length), sha256: hash(bytes) } });
  const params = { inputFileIds: [fileId] };
  const plan = await prisma.analysisPlan.create({ data: { userId, projectId: project.id, pipelineId: "fixture",
    status: "locked", paramsJson: JSON.stringify(params), cpus: 1, memMb: 256, timeSec: 10, sampleCount: 2 } });
  const inputHash = hashPlan(plan, [{ id: file.id, name: file.name, kind: file.kind,
    relPath: file.relPath, size: file.size, sha256: file.sha256 }]);
  const runId = `run-${n}`;
  const revisionId = `revision-${n}`;
  const planJson = JSON.stringify({ planId: plan.id, pipelineId: plan.pipelineId, params,
    cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount });
  await prisma.agentRun.create({ data: { id: runId, userId, projectId: project.id, planId: plan.id,
    status: "completed", engineVersion: "fixture-v1", idempotencyKey: `fixture-${n}`, inputHash,
    approvedPlanRevisionId: revisionId } });
  await prisma.agentPlanRevision.create({ data: { id: revisionId, runId, revision: 1, status: "approved",
    planJson, inputHash, approvedByUserId: userId, approvedAt: new Date("2026-01-01T00:00:00Z") } });
  const stagedInputs = await prisma.$transaction((tx) => capture(tx, {
    planId: plan.id, runId, revision: 1, ownerId: userId, projectId: project.id, inputHash,
  }));
  const payloadJson = JSON.stringify({ revision: 1, inputHash, approvedByUserId: userId, stagedInputs });
  const event = await prisma.agentRunEvent.create({ data: { runId, seq: 1, type: "approval_evidence", payloadJson } });
  const request = { userId, runId, fileId, expectedOutputSha256: expected };
  return { request, path, file, plan, runId, revisionId, event, payloadJson, project };
}

test("binds a real local child execution to an owned completed run, approved snapshot and actual bytes", async () => {
  const f = await fixture();
  const result = await replay(f.request);
  assert.equal(result.scope, "approved-input-local-builtin-transform");
  assert.equal(result.run.id, f.runId);
  assert.equal(result.approval.revisionId, f.revisionId);
  assert.equal(result.approval.eventId, f.event.id);
  assert.equal(result.approval.eventSha256, hash(f.payloadJson));
  assert.equal(result.input.sha256, hash(bytes));
  assert.equal(result.observation.inputSha256, hash(bytes));
  assert.equal(result.observation.output.sum, "4");
  assert.equal(result.expectedOutputSource, "caller-declared");
  assert.equal((await readFile(f.path)).toString(), bytes.toString());
});

test("rejects cross-owner, wrong file, incomplete run and mismatched declared output", async () => {
  const f = await fixture();
  await assert.rejects(replay({ ...f.request, userId: "other-owner" }), /binding_invalid/);
  await assert.rejects(replay({ ...f.request, fileId: "other-file" }), /binding_invalid/);
  await assert.rejects(replay({ ...f.request, expectedOutputSha256: "0".repeat(64) }), /output_mismatch/);
  await prisma.agentRun.update({ where: { id: f.runId }, data: { status: "failed" } });
  await assert.rejects(replay(f.request), /binding_invalid/);
});

test("rejects changed frozen plan fields including sample count", async () => {
  const f = await fixture();
  const revision = await prisma.agentPlanRevision.findUniqueOrThrow({ where: { id: f.revisionId } });
  const altered = { ...JSON.parse(revision.planJson), sampleCount: 3 };
  await prisma.agentPlanRevision.update({ where: { id: f.revisionId }, data: { planJson: JSON.stringify(altered) } });
  await assert.rejects(replay(f.request), /binding_invalid/);
});

test("rejects a changed approval pointer, approver, status or budget", async () => {
  for (const mode of ["pointer", "approver", "status", "budget"] as const) {
    const f = await fixture();
    if (mode === "pointer") await prisma.agentRun.update({ where: { id: f.runId }, data: { approvedPlanRevisionId: "other-revision" } });
    if (mode === "approver") await prisma.agentPlanRevision.update({ where: { id: f.revisionId }, data: { approvedByUserId: "other-owner" } });
    if (mode === "status") await prisma.agentPlanRevision.update({ where: { id: f.revisionId }, data: { status: "draft" } });
    if (mode === "budget") await prisma.agentPlanRevision.update({ where: { id: f.revisionId }, data: { budgetJson: '{"memoryMb":1}' } });
    await assert.rejects(replay(f.request), /binding_invalid/);
  }
});

test("rejects missing, malformed, conflicting, oversized and duplicate approval events", async () => {
  for (const mode of ["missing", "malformed", "conflict", "oversized", "duplicate"] as const) {
    const f = await fixture();
    if (mode === "missing") await prisma.agentRunEvent.delete({ where: { id: f.event.id } });
    if (mode === "malformed") await prisma.agentRunEvent.update({ where: { id: f.event.id }, data: { payloadJson: "{" } });
    if (mode === "conflict") await prisma.agentRunEvent.update({ where: { id: f.event.id }, data: { payloadJson: f.payloadJson.replace(f.request.userId, "other-owner") } });
    if (mode === "oversized") await prisma.agentRunEvent.update({ where: { id: f.event.id }, data: { payloadJson: "a".repeat(256 * 1024 + 1) } });
    if (mode === "duplicate") await prisma.agentRunEvent.create({ data: { runId: f.runId, seq: 2, type: "approval_evidence", payloadJson: f.payloadJson } });
    await assert.rejects(replay(f.request), /binding_invalid/);
  }
});

test("rejects changed metadata, changed bytes and an appended byte", async () => {
  const metadata = await fixture();
  await prisma.projectFile.update({ where: { id: metadata.file.id }, data: { name: "changed.tsv" } });
  await assert.rejects(replay(metadata.request), /approval_input_metadata_changed|binding_invalid/);
  const changed = await fixture();
  await writeFile(changed.path, Buffer.from("value\n9\n5\n-2\n"));
  await assert.rejects(replay(changed.request), /binding_invalid/);
  const grown = await fixture();
  await writeFile(grown.path, Buffer.concat([bytes, Buffer.from("x")]));
  await assert.rejects(replay(grown.request), /binding_invalid/);
});

test("rejects a hardlinked or symlinked input", async (t) => {
  const hard = await fixture();
  try { await link(hard.path, `${hard.path}.link`); }
  catch (error) { t.diagnostic(`hardlink unavailable: ${String(error)}`); }
  const hardStat = await import("node:fs/promises").then((fs) => fs.stat(hard.path));
  if (hardStat.nlink > 1) await assert.rejects(replay(hard.request), /binding_invalid/);
  else t.diagnostic("hardlink subcase unavailable");
  const sym = await fixture();
  const target = `${sym.path}.original`;
  await writeFile(target, bytes);
  await rm(sym.path);
  try { await symlink(target, sym.path, "file"); }
  catch { t.diagnostic("symlink subcase unavailable"); return; }
  await assert.rejects(replay(sym.request), /binding_invalid/);
});

test("rechecks identity after execution and rejects intervening run, input or approval changes", async () => {
  for (const mode of ["approval", "run", "input", "event"] as const) {
    const f = await fixture();
    const original = prisma.$transaction;
    let calls = 0;
    Object.defineProperty(prisma, "$transaction", { configurable: true, writable: true,
      value: async function (this: unknown, ...args: unknown[]) {
        if (++calls === 2) {
          if (mode === "approval") await prisma.agentPlanRevision.update({ where: { id: f.revisionId }, data: { approvedByUserId: "other-owner" } });
          if (mode === "run") await prisma.agentRun.update({ where: { id: f.runId }, data: { engineVersion: "changed" } });
          if (mode === "input") await prisma.projectFile.update({ where: { id: f.file.id }, data: { name: "changed.tsv" } });
          if (mode === "event") await prisma.agentRunEvent.create({ data: { runId: f.runId, seq: 2, type: "approval_evidence", payloadJson: f.payloadJson } });
        }
        return Reflect.apply(original, this, args);
      },
    });
    try { await assert.rejects(replay(f.request), /binding_invalid|approval_input_metadata_changed/); assert.equal(calls, 2); }
    finally { Object.defineProperty(prisma, "$transaction", { configurable: true, writable: true, value: original }); }
  }
});
