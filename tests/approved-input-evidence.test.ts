import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

// Keep generated Prisma state and every test row in a private temporary DB.
const root = mkdtempSync(join(tmpdir(), "approved-input-evidence-"));
const dbFile = join(root, "test.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_POLLER_ENABLED = "0";

let prisma: typeof import("../src/lib/db").prisma;
let capture: typeof import("../src/lib/agent/runtime/approved-input-evidence").captureApprovedInputEvidence;
let hashRecords: typeof import("../src/lib/agent/runtime/run-spec").hashRunSpecRecords;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  ({ prisma } = await import("../src/lib/db"));
  ({ captureApprovedInputEvidence: capture } = await import("../src/lib/agent/runtime/approved-input-evidence"));
  ({ hashRunSpecRecords: hashRecords } = await import("../src/lib/agent/runtime/run-spec"));
});

after(async () => {
  await prisma?.$disconnect();
  await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const userId = randomUUID();
  const user = await prisma.user.create({ data: { id: userId, phone: userId, nickname: "fixture", orgName: "test" } });
  const project = await prisma.project.create({ data: { userId: user.id, name: "fixture" } });
  const ids = [randomUUID(), randomUUID()];
  // The reviewed facts live on the run's own spec now; there is no plan row.
  const spec = {
    specId: `rs_${randomUUID().replaceAll("-", "")}`,
    projectId: project.id,
    pipelineId: "deseq2",
    params: { inputFileIds: ids },
    cpus: 2, memMb: 1024, timeSec: 600, sampleCount: 2,
  };
  const files = [
    { id: ids[0], name: "metadata.tsv", kind: "input", relPath: `${user.id}/${project.id}/metadata.tsv`, size: 12n, sha256: "a".repeat(64) },
    { id: ids[1], name: "counts.tsv", kind: "input", relPath: `${user.id}/${project.id}/counts.tsv`, size: 34n, sha256: "b".repeat(64) },
  ];
  await prisma.projectFile.createMany({ data: files.map(file => ({ ...file, projectId: project.id })) });
  const dbRecords = await prisma.projectFile.findMany({ where: { projectId: project.id }, select: { id: true, name: true, kind: true, relPath: true, size: true, sha256: true }, orderBy: { id: "asc" } });
  return { user, project, spec, files, dbRecords, inputHash: hashRecords(spec, dbRecords) };
}

test("approval evidence binds same-transaction rows in the approved parameter order and contains identity only", async () => {
  const f = await fixture();
  const evidence = await prisma.$transaction(tx => capture(tx, {
    spec: f.spec, runId: "run-fixed-1", revision: 3, ownerId: f.user.id, projectId: f.project.id, inputHash: f.inputHash,
  }));
  assert.deepEqual(evidence.inputs.map(({ fileId, name, sha256, sizeBytes, isolation }) => ({ fileId, name, sha256, sizeBytes, isolation })), [
    { fileId: f.files[0].id, name: "metadata.tsv", sha256: "a".repeat(64), sizeBytes: 12, isolation: "contract_only" },
    { fileId: f.files[1].id, name: "counts.tsv", sha256: "b".repeat(64), sizeBytes: 34, isolation: "contract_only" },
  ]);
  assert.equal(evidence.schema, 1);
  assert.equal(evidence.inputHash, f.inputHash);
  assert.equal(JSON.stringify(evidence).includes(f.user.id), true, "owner identity is part of the binding");
  assert.equal(JSON.stringify(evidence).includes("relPath"), false);
  assert.equal(JSON.stringify(evidence).includes("hostPath"), false);
  assert.equal(JSON.stringify(evidence).includes("/"), false, "no filesystem path or isolation proof is claimed");
});

test("stale approval hash, missing file, and cross-owner file fail closed", async () => {
  const f = await fixture();
  const input = { spec: f.spec, runId: "run-fixed-2", revision: 1, ownerId: f.user.id, projectId: f.project.id, inputHash: f.inputHash };
  await assert.rejects(prisma.$transaction(tx => capture(tx, { ...input, inputHash: "0".repeat(64) })), /approval_input_metadata_changed/);

  await prisma.projectFile.delete({ where: { id: f.files[1].id } });
  await assert.rejects(prisma.$transaction(tx => capture(tx, input)), /approval_input_metadata_changed|plan_input_binding_invalid/);

  const otherId = randomUUID();
  const other = await prisma.user.create({ data: { id: otherId, phone: otherId, nickname: "other", orgName: "test" } });
  const otherProject = await prisma.project.create({ data: { userId: other.id, name: "other" } });
  await prisma.projectFile.create({ data: { ...f.files[1], projectId: otherProject.id } });
  await assert.rejects(prisma.$transaction(tx => capture(tx, input)), /approval_input_metadata_changed|plan_input_binding_invalid/);
});

test("mutated size or hash after approval invalidates the frozen input hash", async () => {
  for (const field of ["size", "sha256"] as const) {
    const f = await fixture();
    await prisma.projectFile.update({
      where: { id: f.files[1].id },
      data: field === "size" ? { size: 35n } : { sha256: "c".repeat(64) },
    });
    await assert.rejects(prisma.$transaction(tx => capture(tx, {
      spec: f.spec, runId: `run-mutated-${field}`, revision: 1, ownerId: f.user.id, projectId: f.project.id, inputHash: f.inputHash,
    })), /approval_input_metadata_changed/);
  }
});
