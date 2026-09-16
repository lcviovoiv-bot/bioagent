import { copyFile, mkdir, readFile, writeFile } from "fs/promises";
import { join } from "path";
import { prisma } from "@/lib/db";
import { freezeForJob, settleBill } from "@/lib/billing/wallet";
import { tickWatchdog } from "@/lib/billing/watchdog";
import { getAdapter } from "@/lib/hpc/adapter";
import { jobWorkDir, stageFileName, writeBlob } from "@/lib/files";
import { newId } from "@/lib/ids";
import { coreHourFen, estimateFrozenFen } from "@/lib/money";
import { assertPipelineSubmittable, getPipeline, pipelinePriceFen } from "@/lib/pipelines/catalog";
import { runBulkRnaseqLocal } from "@/lib/pipelines/bulk-rnaseq";
import { runPipelineStub } from "@/lib/pipelines/stub";
import { runPlot } from "@/lib/plot/run";

export async function ensureProject(userId: string, name = "默认项目") {
  const existing = await prisma.project.findFirst({ where: { userId }, orderBy: { createdAt: "asc" } });
  if (existing) return existing;
  return prisma.project.create({ data: { userId, name } });
}

export async function createDraftPlan(input: {
  userId: string;
  projectId: string;
  pipelineId: string;
  params?: Record<string, unknown>;
  sampleCount?: number;
  cpus?: number;
  memMb?: number;
  timeSec?: number;
}) {
  const pipe = getPipeline(input.pipelineId);
  const sampleCount = input.sampleCount ?? pipe.defaultSamples ?? 1;
  const cpus = input.cpus ?? pipe.defaultCpus;
  const memMb = input.memMb ?? pipe.defaultMemMb;
  const timeSec = input.timeSec ?? pipe.defaultTimeSec;
  const params = { ...(input.params || {}) };
  const estimateFen = estimateFrozenFen({
    pipelinePriceFen: pipelinePriceFen(pipe.id, sampleCount, timeSec),
    cpus,
    timeSec,
    tokenEstimateFen: 15,
  });
  return prisma.analysisPlan.create({
    data: {
      userId: input.userId,
      projectId: input.projectId,
      pipelineId: pipe.id,
      status: "draft",
      paramsJson: JSON.stringify(params),
      cpus,
      memMb,
      timeSec,
      sampleCount,
      estimateFen,
    },
  });
}

export async function confirmAndSubmit(planId: string, userId: string) {
  const plan = await prisma.analysisPlan.findFirst({ where: { id: planId, userId } });
  if (!plan) throw new Error("计划不存在");
  if (plan.status === "confirmed") {
    const existing = await prisma.job.findFirst({ where: { planId: plan.id }, orderBy: { createdAt: "desc" } });
    if (existing) return existing;
  }

  const planParams = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
  assertPipelineSubmittable(plan.pipelineId, planParams);

  const jobId = newId("job");
  const workDir = jobWorkDir(userId, plan.projectId, jobId);
  await mkdir(join(workDir, "in"), { recursive: true });
  await mkdir(join(workDir, "out"), { recursive: true });
  await stageInputs(userId, plan.projectId, workDir, plan.pipelineId);

  const adapterName = plan.pipelineId === "biogenius-v1" ? "biogenius" : process.env.HPC_ADAPTER || "local";
  await prisma.job.create({
    data: {
      id: jobId,
      userId,
      projectId: plan.projectId,
      planId: plan.id,
      pipelineId: plan.pipelineId,
      adapter: adapterName,
      status: "queued",
      cpus: plan.cpus,
      memMb: plan.memMb,
      timeSec: plan.timeSec,
    },
  });

  try {
    await freezeForJob({
      userId,
      jobId,
      pipelinePriceFen: pipelinePriceFen(plan.pipelineId, plan.sampleCount, plan.timeSec),
      cpus: plan.cpus,
      timeSec: plan.timeSec,
      tokenEstimateFen: 15,
    });
  } catch (e) {
    await prisma.job.update({ where: { id: jobId }, data: { status: "failed", error: String(e) } });
    throw e;
  }

  const adapter = getAdapter(adapterName);
  const params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
  const { datasetFileSpecs } = await import("@/lib/datasets");
  const registered = await datasetFileSpecs(userId, plan.projectId);
  if (registered.length) {
    params.files = [...registered, ...((params.files as string[]) || [])];
  }
  if (plan.pipelineId === "biogenius-v1") {
    const { readdir } = await import("fs/promises");
    try {
      const names = await readdir(join(workDir, "in"));
      params.files = [...(Array.isArray(params.files) ? (params.files as string[]) : []), ...names.map((n) => `${join(workDir, "in", n)}: uploaded ${n}`)];
    } catch {
      /* staged files optional */
    }
  }
  const submitted = await adapter.submit({
    jobId,
    pipelineId: plan.pipelineId,
    cpus: plan.cpus,
    memMb: plan.memMb,
    timeSec: plan.timeSec,
    workDir,
    params,
  });

  await prisma.analysisPlan.update({ where: { id: plan.id }, data: { status: "confirmed" } });
  return prisma.job.update({
    where: { id: jobId },
    data: { externalId: submitted.externalId, status: "running", startedAt: new Date() },
  });
}

async function stageInputs(userId: string, projectId: string, workDir: string, pipelineId: string) {
  const files = await prisma.projectFile.findMany({
    where: { projectId, kind: { in: ["input", "counts", "metadata", "table"] } },
  });
  const destIn = join(workDir, "in");
  let copied = 0;
  for (const f of files) {
    try {
      const name = stageFileName(f.kind, f.name, pipelineId);
      if (!name) continue;
      const buf = await readFile(join(process.cwd(), "blobs", f.relPath));
      await writeFile(join(destIn, name), buf);
      copied += 1;
    } catch {
      /* skip */
    }
  }
  if (copied === 0) {
    const demoCounts = join(process.cwd(), "data/demo/counts.tsv");
    const demoMeta = join(process.cwd(), "data/demo/metadata.tsv");
    const biogeniusDemo = join(process.cwd(), "vendor/biogenius/data/demo-counts.tsv");
    try {
      if (pipelineId === "plot-agent-v1") {
        await copyFile(join(process.cwd(), "data/demo/deg.tsv"), join(destIn, "table.tsv")).catch(async () => {
          await copyFile(demoCounts, join(destIn, "table.tsv"));
        });
      } else if (pipelineId === "biogenius-v1") {
        await copyFile(biogeniusDemo, join(destIn, "demo-counts.tsv"));
      } else {
        await copyFile(demoCounts, join(destIn, "counts.tsv"));
        await copyFile(demoMeta, join(destIn, "metadata.tsv"));
      }
    } catch {
      await writeBlob([userId, projectId, "demo", "placeholder.txt"], "missing demo");
    }
  }
}

export async function syncJob(jobId: string) {
  await tickWatchdog(jobId);
  const job = await prisma.job.findUnique({ where: { id: jobId }, include: { bill: true } });
  if (!job) throw new Error("job missing");
  if (["completed", "failed", "paused_forfeit", "cancelled"].includes(job.status)) return job;

  const adapter = getAdapter(job.adapter);
  if (!job.externalId) return job;
  const st = await adapter.status(job.externalId);

  if (st.status === "paused_forfeit") return prisma.job.findUniqueOrThrow({ where: { id: jobId } });

  if (st.status === "completed") {
    const workDir = jobWorkDir(job.userId, job.projectId, job.id);
    if (job.adapter === "mock") {
      try {
        if (job.pipelineId === "bulk-rnaseq-v1") {
          await runBulkRnaseqLocal({ workDir, onLog: () => undefined });
        } else if (job.pipelineId === "plot-agent-v1") {
          const src = join(workDir, "in", "table.tsv");
          const text = await readFile(src, "utf8").catch(async () =>
            readFile(join(process.cwd(), "data/demo/deg.tsv"), "utf8"),
          );
          await runPlot({ kind: "volcano", sourceText: text, outDir: join(workDir, "out") });
        } else {
          await runPipelineStub({ pipelineId: job.pipelineId, workDir });
        }
      } catch {
        /* fixture best-effort */
      }
    }
    await prisma.job.update({
      where: { id: job.id },
      data: { status: "needs_review", logTail: st.logTail, endedAt: new Date() },
    });
    if (job.bill) {
      const compute = coreHourFen(job.cpus, st.elapsedSec);
      const plan = await prisma.analysisPlan.findUnique({ where: { id: job.planId || "" } });
      const samples = plan?.sampleCount ?? 1;
      await prisma.taskBill.update({
        where: { id: job.bill.id },
        data: { computeFen: compute },
      });
      await settleBill({
        billId: job.bill.id,
        actualFen: compute + job.bill.tokenFen + pipelinePriceFen(job.pipelineId, samples, job.timeSec),
        note: "任务完成结算",
      });
    }
    await prisma.job.update({ where: { id: job.id }, data: { status: "completed" } });
    await indexOutputs(job.userId, job.projectId, job.id);
  } else if (st.status === "failed" || st.status === "cancelled") {
    await prisma.job.update({
      where: { id: job.id },
      data: { status: st.status, logTail: st.logTail, endedAt: new Date(), error: st.status },
    });
    if (job.bill) {
      const compute = coreHourFen(job.cpus, st.elapsedSec);
      await settleBill({ billId: job.bill.id, actualFen: compute + job.bill.tokenFen, note: "失败/取消结算" });
    }
  } else {
    await prisma.job.update({
      where: { id: job.id },
      data: { status: st.status, logTail: st.logTail },
    });
  }
  return prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true, plan: true } });
}

async function indexOutputs(userId: string, projectId: string, jobId: string) {
  const { readdir } = await import("fs/promises");
  const dir = join(jobWorkDir(userId, projectId, jobId), "out");
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  for (const name of names) {
    await prisma.projectFile.create({
      data: {
        projectId,
        kind: name.endsWith(".svg") ? "plot" : "output",
        name,
        relPath: join(userId, projectId, jobId, "out", name),
        mime: name.endsWith(".svg") ? "image/svg+xml" : "text/plain",
        size: BigInt(0),
      },
    });
  }
}

export async function cancelJob(jobId: string, userId: string) {
  const job = await prisma.job.findFirst({ where: { id: jobId, userId }, include: { bill: true } });
  if (!job) throw new Error("job missing");
  const adapter = getAdapter(job.adapter);
  if (job.externalId) await adapter.cancel(job.externalId);
  await prisma.job.update({ where: { id: job.id }, data: { status: "cancelled", endedAt: new Date() } });
  if (job.bill && job.bill.status === "running") {
    await settleBill({ billId: job.bill.id, actualFen: job.bill.tokenFen, note: "用户取消" });
  }
  return prisma.job.findUniqueOrThrow({ where: { id: jobId } });
}
