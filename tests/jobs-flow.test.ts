import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { HUMAN_GENETICS_REFUSAL } from "../src/lib/pipelines/catalog";
import { MissingInputError, RunningJobCapError } from "../src/lib/hpc/limits";

const dbUrl = "file:./jobs-flow.db";
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "mock";
// PrismaClient eagerly loads .env on construction (even from test imports), so
// neutralize control-plane vars that would otherwise re-route to hpc-agent.
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.BIOGENIUS_HPC_DEFAULT_QUEUE = "";

before(() => {
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/jobs-flow.db").catch(() => undefined);
});

async function seed(uid: string, phone: string, availableFen = 20000) {
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: uid,
      nickname: uid,
      orgName: "x",
      phone,
      wallet: { create: { availableFen, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
  return { prisma, project };
}

describe("confirmAndSubmit", () => {
  it("double confirm freezes once", async () => {
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const uid = "u-confirm";
    const { prisma, project } = await seed(uid, "13900000031");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    const first = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    const second = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    assert.equal(first.id, second.id);
    const bills = await prisma.taskBill.findMany({ where: { userId: uid } });
    assert.equal(bills.length, 1);
    const ledgers = await prisma.walletLedger.findMany({ where: { userId: uid, kind: "freeze" } });
    assert.equal(ledgers.length, 1);
    await prisma.$disconnect();
  });

  it("refuses silent mouse demo", async () => {
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const uid = "u-nodemo";
    const { prisma, project } = await seed(uid, "13900000032");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
    });
    await assert.rejects(() => confirmAndSubmit(plan.id, uid), (e: unknown) => e instanceof MissingInputError);
    await prisma.$disconnect();
  });

  it("blocks human WGS at draft", async () => {
    const { createDraftPlan } = await import("../src/lib/hpc/jobs");
    const uid = "u-wgs";
    const { prisma, project } = await seed(uid, "13900000033");
    await assert.rejects(
      () =>
        createDraftPlan({
          userId: uid,
          projectId: project.id,
          pipelineId: "wgs-v1",
          params: { species: "human" },
        }),
      (e: unknown) => e instanceof Error && e.message === HUMAN_GENETICS_REFUSAL,
    );
    await prisma.$disconnect();
  });

  it("enforces running-job cap", async () => {
    process.env.MAX_RUNNING_PER_USER = "1";
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const uid = "u-cap";
    const { prisma, project } = await seed(uid, "13900000034");
    const a = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
    });
    const b = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
    });
    await confirmAndSubmit(a.id, uid, { useDemoData: true });
    await assert.rejects(
      () => confirmAndSubmit(b.id, uid, { useDemoData: true }),
      (e: unknown) => e instanceof RunningJobCapError,
    );
    delete process.env.MAX_RUNNING_PER_USER;
    await prisma.$disconnect();
  });

  it("binds chat tokens only to conversation.jobId", async () => {
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const { addTokenFen } = await import("../src/lib/billing/wallet");
    const uid = "u-tok";
    const { prisma, project } = await seed(uid, "13900000035");
    const conv = await prisma.conversation.create({ data: { userId: uid, projectId: project.id } });
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
    });
    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true, conversationId: conv.id });
    const bound = await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } });
    assert.equal(bound.jobId, job.id);
    const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: job.id } });
    await addTokenFen(bill.id, 3);
    const other = await prisma.conversation.create({ data: { userId: uid, projectId: project.id } });
    assert.equal(other.jobId, null);
    await prisma.$disconnect();
  });

  it("stages demo FASTQ into job in/ for bulk-rnaseq-fastq-v1", async () => {
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const { jobWorkDir } = await import("../src/lib/files");
    const { readFile } = await import("fs/promises");
    const { join } = await import("path");
    const uid = "u-fastq";
    const { prisma, project } = await seed(uid, "13900000036", 80000);
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "bulk-rnaseq-fastq-v1",
      sampleCount: 1,
    });
    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    const r1 = await readFile(join(jobWorkDir(uid, project.id, job.id), "in", "sample_R1.fastq"), "utf8");
    assert.match(r1, /^@demo/);
    assert.ok(job.externalId);
    assert.equal(job.adapter, "mock");
    assert.equal(job.externalId.startsWith("yh-"), false);
    await prisma.$disconnect();
  });

  it("routes allowlisted pipeline to hpc-agent and keeps the job claimable (queued)", async () => {
    process.env.BIOGENIUS_AGENT_PIPELINES = "bulk-rnaseq-fastq-v1";
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const uid = "u-agent";
    const { prisma, project } = await seed(uid, "13900000037", 80000);
    const dataset = await prisma.dataset.create({
      data: { userId: uid, projectId: project.id, name: "hpc-demo", source: "external_path", status: "ready" },
    });
    for (const name of ["demo_R1.fastq", "demo_R2.fastq"]) {
      await prisma.datasetObject.create({
        data: {
          datasetId: dataset.id,
          name,
          uri: `hpc:///data/zhisheng/${name}`,
          kind: "fastq",
          status: "registered",
        },
      });
    }
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "bulk-rnaseq-fastq-v1",
      sampleCount: 1,
    });
    const job = await confirmAndSubmit(plan.id, uid);
    assert.equal(job.adapter, "hpc-agent");
    assert.equal(job.status, "queued");
    assert.equal(job.agentLeaseToken, null, "lease must stay free until the agent claims it");
    assert.ok(job.externalId?.startsWith("agent-"));
    const claimable = await prisma.job.count({
      where: { id: job.id, adapter: "hpc-agent", status: "queued", agentLeaseUntil: null },
    });
    assert.equal(claimable, 1);
    delete process.env.BIOGENIUS_AGENT_PIPELINES;
    await prisma.$disconnect();
  });
});
