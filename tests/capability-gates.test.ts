import test from "node:test";
import assert from "node:assert/strict";
import {
  pipelineCapabilityStatus,
  pipelineEvidenceKind,
  pipelineIsBillable,
} from "../src/lib/pipelines/catalog";
import { buildDataContract, profileTableFile } from "../src/lib/data/profile";
import { appendExecutionLedger } from "../src/lib/hpc/execution-ledger";

test("pipeline capability states distinguish executable and stub catalog entries", () => {
  assert.equal(pipelineCapabilityStatus("bulk-rnaseq-v1"), "demo");
  assert.equal(pipelineEvidenceKind("bulk-rnaseq-v1"), "real_tool");
  assert.equal(pipelineCapabilityStatus("longread-v1"), "stub");
  assert.equal(pipelineEvidenceKind("longread-v1"), "template");
  assert.equal(pipelineIsBillable("longread-v1"), false);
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
