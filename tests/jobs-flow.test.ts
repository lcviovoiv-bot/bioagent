import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { MissingInputError, RunningJobCapError } from "../src/lib/hpc/limits";

const dbUrl = "file:./jobs-flow.db";
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "mock";
// PrismaClient eagerly loads .env on construction (even from test imports), so
// neutralize control-plane vars that would otherwise re-route to hpc-agent.
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.BIOGENIUS_HPC_DEFAULT_QUEUE = "";

before(async () => {
  // Remove leftovers from a prior crashed run so `db push` always starts from
  // an empty database (Windows may keep the file locked by a lingering
  // Prisma engine; unlink failures are ignored on purpose).
  const { rm } = await import("fs/promises");
  await rm("prisma/jobs-flow.db", { force: true }).catch(() => undefined);
  await rm("prisma/jobs-flow.db-journal", { force: true }).catch(() => undefined);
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

  it("drafts human WGS instead of refusing at submit", async () => {
    const { createDraftPlan } = await import("../src/lib/hpc/jobs");
    const uid = "u-wgs";
    const { prisma, project } = await seed(uid, "13900000033");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "wgs-v1",
      params: { species: "human" },
    });
    assert.equal(plan.pipelineId, "wgs-v1");
    await prisma.$disconnect();
  });

  it("records the planner's node decision for germline calling and not for other pipelines", async () => {
    const { createDraftPlan } = await import("../src/lib/hpc/jobs");
    const uid = "u-scatter";
    const { prisma, project } = await seed(uid, "13900000099");
    type Scatter = { nodes: number; shardsPerNode: number; reason: string };
    const read = (plan: { paramsJson: string }) => (JSON.parse(plan.paramsJson) as { scatter?: Scatter }).scatter;
    const wgs = await createDraftPlan({ userId: uid, projectId: project.id, pipelineId: "wgs-v1", params: { species: "human" } });
    const scatter = read(wgs);
    assert.ok(scatter, "wgs plan carries a scatter block");
    assert.equal(scatter.nodes, 8);
    assert.equal(scatter.shardsPerNode, 4);
    assert.ok(scatter.reason.length > 0);
    // The first plan pins the project's species, so the bacterial case needs a project of its own.
    const bacterial = await prisma.project.create({ data: { userId: uid, name: "bacterial" } });
    const small = await createDraftPlan({ userId: uid, projectId: bacterial.id, pipelineId: "wgs-v1", params: { species: "ecoli", speciesSource: "query" } });
    assert.equal(read(small)?.nodes, 1);
    const plot = await createDraftPlan({ userId: uid, projectId: project.id, pipelineId: "plot-agent-v1", sampleCount: 1 });
    assert.equal(read(plot), undefined);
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

  it("refuses a read pipeline before freezing when no R1 read was staged", async () => {
    // Real regression: a job bound to only the _2 mate reached the node and died
    // with "no R1 FASTQ in in/" AFTER the credits were frozen and the queue wait.
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const uid = "u-r2-only";
    const { prisma, project } = await seed(uid, "13900000041");
    const { writeBlob, sha256 } = await import("../src/lib/files");
    // The blob must exist and match its recorded digest: staging copies real
    // bytes, so a bare DB row raises ENOENT / sha256 mismatch before the R1
    // check has anything to inspect.
    const r2Bytes = Buffer.from("@r\nACGTACGTAC\n+\nIIIIIIIIII\n");
    await writeBlob([uid, project.id, "in", "SRR1_2.fastq.gz"], r2Bytes);
    await prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind: "fastq",
        name: "SRR1_2.fastq.gz",
        relPath: `${uid}/${project.id}/in/SRR1_2.fastq.gz`,
        mime: "application/gzip",
        size: BigInt(r2Bytes.length),
        sha256: sha256(r2Bytes),
      },
    });
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "bulk-rnaseq-fastq-v1",
      sampleCount: 1,
      params: { selectedInputs: [{ id: "f1", name: "SRR1_2.fastq.gz", kind: "fastq" }] },
    });
    await assert.rejects(
      () => confirmAndSubmit(plan.id, uid, { useDemoData: false }),
      /缺少 R1|未检测到 FASTQ/,
    );
    // Nothing may be billed: no job row, plan rolled back to draft.
    const jobs = await prisma.job.count({ where: { userId: uid } });
    assert.equal(jobs, 0);
    const after = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(after.status, "draft");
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
    // Demo reads ship gzipped now (20k simulated pairs from the plasmid the
    // Tianhe STAR index is built from); the pipeline globs `*_R1.f*q*`.
    const r1 = await readFile(join(jobWorkDir(uid, project.id, job.id), "in", "sample_R1.fastq.gz"));
    assert.equal(r1[0], 0x1f);
    assert.equal(r1[1], 0x8b);
    assert.ok(job.externalId);
    assert.equal(job.adapter, "mock");
    assert.equal(job.externalId.startsWith("yh-"), false);
    await prisma.$disconnect();
  });

  it("completes a demo fastq job with provenance, acceptance, and real output indexing", async () => {
    const { confirmAndSubmit, createDraftPlan, syncJob } = await import("../src/lib/hpc/jobs");
    const { jobWorkDir } = await import("../src/lib/files");
    const { readFile } = await import("fs/promises");
    const { join } = await import("path");
    const uid = "u-complete";
    const { prisma, project } = await seed(uid, "13900000038", 80000);
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "bulk-rnaseq-fastq-v1",
      sampleCount: 1,
    });
    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true });

    let row = job;
    for (let i = 0; i < 24 && !["completed", "failed"].includes(row.status); i++) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      row = await syncJob(job.id);
    }
    assert.equal(row.status, "completed", `job must complete through the real local path (got ${row.status}: ${row.error ?? ""})`);

    const workDir = jobWorkDir(uid, project.id, job.id);
    // The acceptance gate passed: real pipeline outputs exist.
    const counts = await readFile(join(workDir, "out", "counts.txt"), "utf8");
    assert.match(counts, /Geneid\tChr\t/);
    // Provenance ships inside the delivered package.
    const provenance = JSON.parse(await readFile(join(workDir, "out", "PROVENANCE.json"), "utf8")) as {
      schema: string;
      pipelineId: string;
      executionMode: string;
      adapter: string;
      inputs: Array<{ sha256: string }>;
    };
    assert.equal(provenance.schema, "biogenius.delivery-provenance/v1");
    assert.equal(provenance.pipelineId, "bulk-rnaseq-fastq-v1");
    assert.equal(provenance.executionMode, "live");
    assert.equal(provenance.adapter, "mock");
    assert.ok(Array.isArray(provenance.inputs) && provenance.inputs.length > 0, "bound inputs must be recorded");
    assert.match(provenance.inputs[0].sha256, /^[a-f0-9]{64}$/);
    // Recursive indexing recorded real size + sha256, not placeholders.
    const files = await prisma.projectFile.findMany({ where: { projectId: project.id } });
    const countsFile = files.find((file) => file.name === "counts.txt");
    assert.ok(countsFile, "counts.txt must be indexed");
    assert.ok(Number(countsFile.size) > 0, "indexed size must be real");
    assert.match(countsFile.sha256 ?? "", /^[a-f0-9]{64}$/);
    // Completion settled the bill.
    const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: job.id } });
    assert.equal(bill.status, "settled");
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
    const objects = [];
    for (const name of ["demo_R1.fastq", "demo_R2.fastq"]) {
      objects.push(await prisma.datasetObject.create({
        data: {
          datasetId: dataset.id,
          name,
          uri: `hpc:///data/zhisheng/${name}`,
          kind: "fastq",
          status: "registered",
        },
      }));
    }
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "bulk-rnaseq-fastq-v1",
      sampleCount: 1,
      params: { datasetObjectIds: objects.map((object) => object.id) },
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
