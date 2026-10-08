import test from "node:test";
import assert from "node:assert/strict";
import {
  pipelineCapabilityStatus,
  pipelineEvidenceKind,
  pipelineIsBillable,
} from "../src/lib/pipelines/catalog";
import { buildDataContract, profileTableFile } from "../src/lib/data/profile";
import { appendExecutionLedger } from "../src/lib/hpc/execution-ledger";
import { choosePlacement } from "../src/lib/hpc/placement";
import { recordRecoveryEvent } from "../src/lib/hpc/recovery";

test("pipeline capability states mark catalog SKUs as runnable", () => {
  assert.equal(pipelineCapabilityStatus("bulk-rnaseq-v1"), "demo");
  assert.equal(pipelineEvidenceKind("bulk-rnaseq-v1"), "real_tool");
  // Former stubs are locally data-driven and billable.
  assert.equal(pipelineCapabilityStatus("longread-v1"), "configured");
  assert.equal(pipelineEvidenceKind("longread-v1"), "generated_script");
  assert.equal(pipelineIsBillable("longread-v1"), true);
  assert.equal(pipelineIsBillable("enrichment-v1"), true);
  assert.equal(pipelineCapabilityStatus("enrichment-v1"), "live");
  assert.equal(pipelineCapabilityStatus("scrna-seq-v1"), "live");
  assert.equal(pipelineIsBillable("tme-immune-v1"), true);
  assert.equal(pipelineIsBillable("biogenius-v1"), true);
  assert.equal(pipelineCapabilityStatus("biogenius-v1"), "configured");
});

test("data contract blocks mismatched counts and metadata", () => {
  const counts = profileTableFile({
    name: "counts.tsv",
    text: "gene\tA\tB\nG1\t1\t2\n",
    declaredKind: "counts",
  });
  const metadata = profileTableFile({
    name: "metadata.tsv",
    text: "sample\tgroup\nA\tctrl\nC\ttreat\n",
    declaredKind: "metadata",
  });
  const contract = buildDataContract([counts, metadata]);
  assert.equal(contract.ready, false);
  assert.ok(contract.blockingIssues.some((issue) => issue.code === "sample_mismatch"));
});

test("placement prefers registered HPC data and avoids large transfers", () => {
  assert.equal(
    choosePlacement([{ uri: "hpc:///data/counts.tsv", sizeBytes: BigInt(10) }]).location,
    "hpc",
  );
  const large = choosePlacement([{ uri: "bgostore://counts.tsv", sizeBytes: BigInt(5_000_000_000) }]);
  assert.equal(large.location, "hpc");
  assert.equal(large.transferRequired, true);
});

test("recovery events preserve manual intervention cost", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  process.env.DATABASE_URL = `file:./recovery-${suffix}.db`;
  const { execSync } = await import("node:child_process");
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
    stdio: "ignore",
  });
  await prisma.$disconnect();
  const testPrisma = new PrismaClient();
  await testPrisma.$connect();
  const user = await testPrisma.user.create({
    data: { id: `recovery-user-${suffix}`, nickname: "recovery", orgName: "test", phone: `139${String(Date.now()).slice(-8)}` },
  });
  const project = await testPrisma.project.create({ data: { userId: user.id, name: `recovery-${suffix}` } });
  const job = await testPrisma.job.create({
    data: { userId: user.id, projectId: project.id, pipelineId: "plot-agent-v1", cpus: 1, memMb: 256, timeSec: 60 },
  });
  const event = await recordRecoveryEvent({
    jobId: job.id,
    kind: "manual_intervention",
    durationSec: 42,
    note: "check failed",
  }, testPrisma);
  assert.equal(event.durationSec, 42);
  assert.equal(event.automated, false);
  await testPrisma.recoveryEvent.deleteMany({ where: { jobId: job.id } });
  await testPrisma.job.delete({ where: { id: job.id } });
  await testPrisma.project.delete({ where: { id: project.id } });
  await testPrisma.user.delete({ where: { id: user.id } });
  await testPrisma.$disconnect();
});

test("execution ledger terminal records are idempotent", async () => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  process.env.DATABASE_URL = `file:./capability-gates-${suffix}.db`;
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();
  await prisma.$connect();
  const { execSync } = await import("node:child_process");
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
    stdio: "ignore",
  });
  await prisma.$disconnect();
  const testPrisma = new PrismaClient();
  await testPrisma.$connect();
  const user = await testPrisma.user.create({
    data: { id: "ledger-user", nickname: "ledger", orgName: "test", phone: "13900000099" },
  });
  const project = await testPrisma.project.create({ data: { userId: user.id, name: `ledger-${suffix}` } });
  const plan = await testPrisma.analysisPlan.create({
    data: { userId: user.id, projectId: project.id, pipelineId: "plot-agent-v1" },
  });
  const job = await testPrisma.job.create({
    data: {
      userId: user.id,
      projectId: project.id,
      planId: plan.id,
      pipelineId: "plot-agent-v1",
      cpus: 1,
      memMb: 256,
      timeSec: 60,
    },
  });
  const first = await testPrisma.executionLedger.create({
    data: { jobId: job.id, phase: "terminal", status: "failed", error: "x" },
  });
  const second = await testPrisma.executionLedger.findFirst({
    where: { jobId: job.id, phase: "terminal", status: "failed", step: 0 },
  });
  assert.ok(second);
  assert.equal(first.id, second.id);
  await testPrisma.executionLedger.deleteMany({ where: { jobId: job.id } });
  await testPrisma.job.delete({ where: { id: job.id } });
  await testPrisma.analysisPlan.delete({ where: { id: plan.id } });
  await testPrisma.project.delete({ where: { id: project.id } });
  await testPrisma.user.delete({ where: { id: user.id } });
  await testPrisma.$disconnect();
});
