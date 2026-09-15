import { copyFile, mkdir, readFile, writeFile } from "fs/promises";
import { join } from "path";
import { prisma } from "@/lib/db";
import { freezeForJob, settleBill } from "@/lib/billing/wallet";
import { tickWatchdog } from "@/lib/billing/watchdog";
import { getAdapter } from "@/lib/hpc/adapter";
import { jobWorkDir, writeBlob } from "@/lib/files";
import { newId } from "@/lib/ids";
import { coreHourFen, estimateFrozenFen } from "@/lib/money";
import { COMING_SOON, getPipeline, pipelinePriceFen } from "@/lib/pipelines/catalog";
import { runBulkRnaseqLocal } from "@/lib/pipelines/bulk-rnaseq";
import { runPlotInSandbox } from "@/lib/plot/sandbox";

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
  const closed = COMING_SOON.find((c) => c.id === input.pipelineId);
  if (closed) throw new Error(closed.refusal);
  const pipe = getPipeline(input.pipelineId);
  const sampleCount = input.sampleCount ?? 6;
  const cpus = input.cpus ?? pipe.defaultCpus;
  const memMb = input.memMb ?? pipe.defaultMemMb;
  const timeSec = input.timeSec ?? pipe.defaultTimeSec;
  const estimateFen = estimateFrozenFen({
    pipelinePriceFen: pipelinePriceFen(pipe.id, sampleCount),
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
      paramsJson: JSON.stringify(input.params || {}),
      cpus,
      memMb,
      timeSec,
      sampleCount,
      estimateFen,
    },
  });
}

async function existingJobForPlan(planId: string, userId: string) {
  return prisma.job.findFirst({ where: { planId, userId }, orderBy: { createdAt: "desc" } });
}

async function revertPlanToDraft(planId: string) {
  await prisma.analysisPlan.updateMany({
    where: { id: planId, status: { in: ["confirming"] } },
    data: { status: "draft" },
  });
}

export async function confirmAndSubmit(planId: string, userId: string) {
  const plan = await prisma.analysisPlan.findFirst({ where: { id: planId, userId } });
  if (!plan) throw new Error("计划不存在");

  if (plan.status === "confirmed" || plan.status === "confirming") {
    const existing = await existingJobForPlan(plan.id, userId);
    if (existing) return existing;
    if (plan.status === "confirmed") throw new Error("计划已确认但任务缺失");
  }

  const claimed = await prisma.analysisPlan.updateMany({
    where: { id: planId, userId, status: "draft" },
    data: { status: "confirming" },
  });
  if (claimed.count === 0) {
    const existing = await existingJobForPlan(planId, userId);
    if (existing) return existing;
    const fresh = await prisma.analysisPlan.findFirst({ where: { id: planId, userId } });
    if (fresh?.status === "confirming") {
      const ageMs = Date.now() - fresh.updatedAt.getTime();
      if (ageMs < 30_000) throw new Error("计划正在提交，请稍后刷新");
      await revertPlanToDraft(planId);
      throw new Error("上次提交中断，请重试");
    }
    throw new Error("计划无法提交");
  }

  const jobId = newId("job");
  const workDir = jobWorkDir(userId, plan.projectId, jobId);
  try {
    await mkdir(join(workDir, "in"), { recursive: true });
    await mkdir(join(workDir, "out"), { recursive: true });
    await stageInputs(userId, plan.projectId, workDir, plan.pipelineId);

    await prisma.job.create({
      data: {
        id: jobId,
        userId,
        projectId: plan.projectId,
        planId: plan.id,
        pipelineId: plan.pipelineId,
        adapter: process.env.HPC_ADAPTER || "local",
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
        pipelinePriceFen: pipelinePriceFen(plan.pipelineId, plan.sampleCount),
        cpus: plan.cpus,
        timeSec: plan.timeSec,
        tokenEstimateFen: 15,
      });
    } catch (e) {
      await prisma.job.update({ where: { id: jobId }, data: { status: "failed", error: String(e) } });
      await revertPlanToDraft(plan.id);
      throw e;
    }

    const adapter = getAdapter();
    const params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
    let submitted: { externalId: string };
    try {
      submitted = await adapter.submit({
        jobId,
        pipelineId: plan.pipelineId,
        cpus: plan.cpus,
        memMb: plan.memMb,
        timeSec: plan.timeSec,
        workDir,
        params,
      });
    } catch (e) {
      const job = await prisma.job.findUnique({ where: { id: jobId }, include: { bill: true } });
      if (job?.bill && job.bill.status === "running") {
        await settleBill({ billId: job.bill.id, actualFen: 0, note: "适配器提交失败，已解冻" });
      }
      await prisma.job.update({
        where: { id: jobId },
        data: { status: "failed", error: String(e instanceof Error ? e.message : e) },
      });
      await revertPlanToDraft(plan.id);
      throw e;
    }

    await prisma.analysisPlan.update({ where: { id: plan.id }, data: { status: "confirmed" } });
    return prisma.job.update({
      where: { id: jobId },
      data: { externalId: submitted.externalId, status: "running", startedAt: new Date() },
    });
  } catch (e) {
    await revertPlanToDraft(plan.id);
    throw e;
  }
}

async function stageInputs(userId: string, projectId: string, workDir: string, pipelineId: string) {
  const files = await prisma.projectFile.findMany({ where: { projectId, kind: "input" } });
  const destIn = join(workDir, "in");
  let copied = 0;
  for (const f of files) {
    try {
      const buf = await readFile(join(process.cwd(), "blobs", f.relPath));
      const name = f.name.toLowerCase().includes("meta") ? "metadata.tsv" : pipelineId === "plot-agent-v1" ? "table.tsv" : "counts.tsv";
      if (f.name.toLowerCase().includes("count") || f.name.endsWith(".tsv") || f.name.endsWith(".csv")) {
        await writeFile(join(destIn, name), buf);
        copied += 1;
      }
    } catch {
      /* skip */
    }
  }
  if (copied === 0) {
    const demoCounts = join(process.cwd(), "data/demo/counts.tsv");
    const demoMeta = join(process.cwd(), "data/demo/metadata.tsv");
    try {
      await copyFile(demoCounts, join(destIn, pipelineId === "plot-agent-v1" ? "table.tsv" : "counts.tsv"));
      await copyFile(demoMeta, join(destIn, "metadata.tsv"));
      if (pipelineId === "plot-agent-v1") {
        await copyFile(join(process.cwd(), "data/demo/deg.tsv"), join(destIn, "table.tsv")).catch(async () => {
          await copyFile(demoCounts, join(destIn, "table.tsv"));
        });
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
        } else {
          const src = join(workDir, "in", "table.tsv");
          const text = await readFile(src, "utf8").catch(async () => readFile(join(process.cwd(), "data/demo/deg.tsv"), "utf8"));
          await runPlotInSandbox({ kind: "volcano", sourceText: text, workDir, outDir: join(workDir, "out") });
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
        actualFen: compute + job.bill.tokenFen + pipelinePriceFen(job.pipelineId, samples),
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
        size: 0,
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
