import { copyFile, mkdir, readFile, writeFile } from "fs/promises";
import { join } from "path";
import { prisma } from "@/lib/db";
import { freezeForJob, settleBill } from "@/lib/billing/wallet";
import { tickWatchdog } from "@/lib/billing/watchdog";
import { getAdapter } from "@/lib/hpc/adapter";
import { persistAdapterSnapshot } from "@/lib/hpc/persist";
import { ACTIVE_JOB_STATUSES, MissingInputError, RunningJobCapError, maxRunningPerUser } from "@/lib/hpc/limits";
import { allowlistedQueue } from "@/lib/hpc/his";
import { isFastqFilename, jobWorkDir, stageFileName, writeBlob } from "@/lib/files";
import { newId } from "@/lib/ids";
import { nanoid } from "nanoid";
import { biogeniusPlan, type BiogeniusChainStep } from "@/lib/biogenius/client";
import { BIOGENIUS_DEMO_TEMPLATE_ID, biogeniusDemoChainSteps } from "@/lib/biogenius/demo-plan";
import { advanceBiogeniusOrchestration } from "@/lib/hpc/orchestration";
import {
  assertCanConfirm,
  assertCanSubmit,
  initialWorkflowStage,
  parseWorkflowMeta,
  serializeWorkflowMeta,
  shortPathCompletedStage,
  usesStepOrchestration,
  type WorkflowMeta,
} from "@/lib/workflow/stages";
import { coreHourFen, estimateFrozenFen } from "@/lib/money";
import { assertPipelineSubmittable, getPipeline, pipelinePriceFen, pipelineRuntimePin } from "@/lib/pipelines/catalog";
import { assertExternalDepsConfigured, externalDepsOfSku } from "@/lib/pipelines/external-deps";
import { runBulkRnaseqLocal } from "@/lib/pipelines/bulk-rnaseq";
import { runBulkRnaseqFastqLocal } from "@/lib/pipelines/bulk-rnaseq-fastq";
import { runPipelineStub } from "@/lib/pipelines/stub";
import { runPlotIsolated } from "@/lib/plot/isolated";
import { stageObjectToFile } from "@/lib/object-store";
import { hubHierarchyParams } from "@/lib/pipelines/hub-hierarchy";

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
  const params = { ...hubHierarchyParams(input.pipelineId, input.params), ...(input.params || {}) };
  const pipe = assertPipelineSubmittable(input.pipelineId, params);
  const sampleCount = input.sampleCount ?? pipe.defaultSamples ?? 1;
  const cpus = input.cpus ?? pipe.defaultCpus;
  const memMb = input.memMb ?? pipe.defaultMemMb;
  const timeSec = input.timeSec ?? pipe.defaultTimeSec;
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
      workflowStage: initialWorkflowStage(),
    },
  });
}

async function existingJobForPlan(planId: string, userId: string) {
  return prisma.job.findFirst({ where: { planId, userId }, orderBy: { createdAt: "desc" } });
}

async function revertPlanToDraft(planId: string, workflowStage = "plan") {
  await prisma.analysisPlan.updateMany({
    where: { id: planId, status: { in: ["confirming"] } },
    data: { status: "draft", workflowStage },
  });
}

export async function confirmAndSubmit(
  planId: string,
  userId: string,
  opts?: { useDemoData?: boolean; conversationId?: string },
) {
  const plan = await prisma.analysisPlan.findFirst({ where: { id: planId, userId } });
  if (!plan) throw new Error("计划不存在");

  if (plan.status === "confirmed" || plan.status === "confirming") {
    const existing = await existingJobForPlan(plan.id, userId);
    if (existing) return existing;
    if (plan.status === "confirmed") throw new Error("计划已确认但任务缺失");
  }

  const planStage = (plan.workflowStage || "plan") as import("@/lib/workflow/stages").WorkflowStage;
  assertCanConfirm(plan.status, planStage);

  const claimed = await prisma.analysisPlan.updateMany({
    where: { id: planId, userId, status: "draft" },
    data: { status: "confirming", workflowStage: "confirm" },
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

  const planParams: Record<string, unknown> = {
    ...(JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>),
    ...(opts?.useDemoData ? { useDemoData: true } : {}),
  };
  const chainSteps = Array.isArray(planParams.chainSteps)
    ? (planParams.chainSteps as BiogeniusChainStep[])
    : null;
  try {
    assertPipelineSubmittable(plan.pipelineId, planParams);
    if (!opts?.useDemoData) {
      const chainSkuIds = chainSteps?.map((s) => String(s.sku)).filter(Boolean);
      assertExternalDepsConfigured(plan.pipelineId, externalDepsOfSku(plan.pipelineId), {
        chainSkuIds,
      });
    }
  } catch (e) {
    await revertPlanToDraft(plan.id);
    throw e;
  }
  const chainOrchestration = Boolean(chainSteps?.length && usesStepOrchestration(plan.pipelineId));
  const agentPipelines = new Set(
    (process.env.BIOGENIUS_AGENT_PIPELINES || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  const adapterName =
    plan.pipelineId === "biogenius-v1" || chainOrchestration
      ? "biogenius"
      : agentPipelines.has(plan.pipelineId)
        ? "hpc-agent"
      : process.env.HPC_ADAPTER || "local";
  const cap = maxRunningPerUser(adapterName);
  const running = await prisma.job.count({
    where: { userId, status: { in: [...ACTIVE_JOB_STATUSES] } },
  });
  if (running >= cap) {
    await revertPlanToDraft(plan.id);
    throw new RunningJobCapError(cap);
  }

  const jobId = newId("job");
  const workDir = jobWorkDir(userId, plan.projectId, jobId);
  const confirmToken = nanoid(24);
  const orchestration = usesStepOrchestration(plan.pipelineId) || chainOrchestration;
  const workflowMeta: WorkflowMeta = {
    confirmToken,
    orchestration,
    chainTemplateId: typeof planParams.chainTemplateId === "string" ? planParams.chainTemplateId : undefined,
    totalSteps:
      plan.pipelineId === "biogenius-v1" || chainOrchestration
        ? chainSteps?.length ??
          (Array.isArray((planParams.plan as { plan?: unknown[] })?.plan)
            ? ((planParams.plan as { plan?: unknown[] }).plan?.length ?? undefined)
            : undefined)
        : 1,
  };
  try {
    await mkdir(join(workDir, "in"), { recursive: true });
    await mkdir(join(workDir, "out"), { recursive: true });
    await stageInputs(userId, plan.projectId, workDir, plan.pipelineId, planParams, {
      allowExternalPaths: adapterName === "hpc-agent",
    });

    await prisma.job.create({
      data: {
        id: jobId,
        userId,
        projectId: plan.projectId,
        planId: plan.id,
        pipelineId: plan.pipelineId,
        adapter: adapterName,
        status: "queued",
        workflowStage: "execute",
        workflowMetaJson: serializeWorkflowMeta(workflowMeta),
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
      await revertPlanToDraft(plan.id);
      throw e;
    }

    const adapter = getAdapter(adapterName);
    const pin = pipelineRuntimePin(getPipeline(plan.pipelineId));
    const queue = allowlistedQueue(
      typeof planParams.queue === "string" ? planParams.queue : undefined,
      pin.queue,
    );
    const params = { ...planParams };
    const { datasetFileSpecs } = await import("@/lib/datasets");
    const registered = await datasetFileSpecs(userId, plan.projectId);
    if (registered.length) {
      params.files = [...registered, ...((params.files as string[]) || [])];
    }
    if (plan.pipelineId === "biogenius-v1" || chainOrchestration) {
      const { readdir } = await import("fs/promises");
      try {
        const names = await readdir(join(workDir, "in"));
        params.files = [
          ...(Array.isArray(params.files) ? (params.files as string[]) : []),
          ...names.map((n) => `${join(workDir, "in", n)}: uploaded ${n}`),
        ];
      } catch {
        /* staged files optional */
      }
    }

    let submitted: { externalId: string };
    try {
      assertCanSubmit("confirming", "confirm");
      if (orchestration && (plan.pipelineId === "biogenius-v1" || chainOrchestration)) {
        const taskId = String(planParams.taskId || jobId.replace(/^job_/, "bm")).slice(0, 24);
        workflowMeta.taskId = taskId;
        const files = Array.isArray(params.files) ? (params.files as string[]) : [];
        // Always call gateway /plan before confirm/execute when this job has no prior taskId.
        // Catalog-drafted biogenius-v1 used to skip /plan and hit GET /jobs → "unknown task".
        if (!planParams.taskId) {
          const useDemo = opts?.useDemoData === true || planParams.useDemoData === true;
          let stepsForPlan = chainSteps?.length ? chainSteps : null;
          let templateId = String(planParams.chainTemplateId || "");
          if (!stepsForPlan?.length && useDemo) {
            stepsForPlan = biogeniusDemoChainSteps();
            templateId = templateId || BIOGENIUS_DEMO_TEMPLATE_ID;
          }
          const bm = await biogeniusPlan({
            goal: String(
              planParams.goal ||
                planParams.chainTemplateName ||
                (useDemo ? "BioGenius Biomni demo (template PLAN, no LLM)" : "BioGenius analysis"),
            ),
            files,
            taskId,
            ...(stepsForPlan?.length
              ? { chainTemplateId: templateId, chainSteps: stepsForPlan }
              : {}),
          });
          params.taskId = bm.taskId;
          params.plan = bm.plan;
          if (stepsForPlan?.length) {
            params.chainSteps = stepsForPlan;
            params.chainTemplateId = templateId;
            workflowMeta.chainTemplateId = templateId;
          }
          workflowMeta.totalSteps = (bm.plan.plan || []).length || stepsForPlan?.length || 1;
        } else {
          workflowMeta.totalSteps = Array.isArray((planParams.plan as { plan?: unknown[] })?.plan)
            ? ((planParams.plan as { plan?: unknown[] }).plan?.length ?? 1)
            : chainSteps?.length ?? 1;
        }
        await prisma.job.update({
          where: { id: jobId },
          data: { workflowMetaJson: serializeWorkflowMeta(workflowMeta), adapter: adapterName },
        });
        await prisma.analysisPlan.update({
          where: { id: plan.id },
          data: { paramsJson: JSON.stringify({ ...planParams, ...params }) },
        });
        await advanceBiogeniusOrchestration({
          jobId,
          userId,
          taskId: String(params.taskId || taskId),
          workDir,
          files,
          confirmToken,
        });
        submitted = { externalId: `biogenius-${String(params.taskId || taskId)}` };
      } else {
        if (adapter.stageIn && adapterName === "tianhe-yh") {
          await adapter.stageIn({
            userId,
            jobId,
            projectId: plan.projectId,
            pipelineId: plan.pipelineId,
            workDir,
          });
        }
        submitted = await adapter.submit({
          jobId,
          pipelineId: plan.pipelineId,
          cpus: plan.cpus,
          memMb: plan.memMb,
          timeSec: plan.timeSec,
          workDir,
          params: { ...params, confirmToken },
          userId,
          projectId: plan.projectId,
          queue,
        });
      }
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

    if (opts?.conversationId) {
      await prisma.conversation.updateMany({
        where: { id: opts.conversationId, userId },
        data: { jobId },
      });
    } else {
      const conv = await prisma.conversation.findFirst({ where: { userId }, orderBy: { createdAt: "desc" } });
      if (conv) await prisma.conversation.update({ where: { id: conv.id }, data: { jobId } });
    }

    await prisma.analysisPlan.update({
      where: { id: plan.id },
      data: { status: "confirmed", workflowStage: "execute", paramsJson: JSON.stringify(params) },
    });
    const agentPending = adapterName === "hpc-agent";
    const jobAfterSubmit = await prisma.job.update({
      where: { id: jobId },
      data: agentPending
        ? {
            externalId: submitted.externalId,
            status: "queued",
            workflowStage: "execute",
            adapterStatus: "queued",
          }
        : {
            externalId: submitted.externalId,
            status: "running",
            workflowStage: "execute",
            startedAt: new Date(),
            adapterStatus: "running",
          },
    });
    await persistAdapterSnapshot({
      externalId: submitted.externalId,
      jobId,
      status: agentPending ? "queued" : "running",
      elapsedSec: 1,
    });
    return jobAfterSubmit;
  } catch (e) {
    await revertPlanToDraft(plan.id);
    throw e;
  }
}

async function stageInputs(
  userId: string,
  projectId: string,
  workDir: string,
  pipelineId: string,
  params: Record<string, unknown>,
  opts?: { allowExternalPaths?: boolean },
) {
  const files = await prisma.projectFile.findMany({
    where: { projectId, kind: { in: ["input", "counts", "metadata", "table", "fastq"] } },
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
  const objects = await prisma.datasetObject.findMany({
    where: { dataset: { projectId, userId }, status: { in: ["registered", "uploaded"] } },
  });
  for (const obj of objects) {
    if (pipelineId === "bulk-rnaseq-fastq-v1" && obj.kind !== "fastq" && !isFastqFilename(obj.name)) continue;
    const destName = stageFileName(obj.kind || "input", obj.name, pipelineId);
    if (!destName) continue;
    try {
      await stageObjectToFile(obj.uri || obj.objectKey, join(destIn, destName));
      copied += 1;
    } catch {
      /* remote HPC path may not exist on this host */
    }
  }
  if (copied > 0) return;

  if (opts?.allowExternalPaths && objects.some((obj) => obj.uri.startsWith("hpc://"))) return;
  if (params.useDemoData !== true) {
    throw new MissingInputError();
  }

  const demoCounts = join(process.cwd(), "data/demo/counts.tsv");
  const demoMeta = join(process.cwd(), "data/demo/metadata.tsv");
  const biogeniusDemo = join(process.cwd(), "vendor/biogenius/data/demo-counts.tsv");
  try {
    const biomniDir = join(process.cwd(), "data/demo/biomni");
    if (pipelineId === "plot-agent-v1") {
      await copyFile(join(process.cwd(), "data/demo/deg.tsv"), join(destIn, "table.tsv")).catch(async () => {
        await copyFile(demoCounts, join(destIn, "table.tsv"));
      });
    } else if (pipelineId === "biogenius-v1") {
      await copyFile(biogeniusDemo, join(destIn, "demo-counts.tsv"));
    } else if (pipelineId === "bulk-rnaseq-fastq-v1") {
      await copyFile(join(process.cwd(), "data/demo/sample_R1.fastq"), join(destIn, "sample_R1.fastq"));
      await copyFile(join(process.cwd(), "data/demo/sample_R2.fastq"), join(destIn, "sample_R2.fastq"));
    } else {
      await copyFile(demoCounts, join(destIn, "counts.tsv"));
      await copyFile(demoMeta, join(destIn, "metadata.tsv"));
    }
    await copyFile(join(biomniDir, "genes.txt"), join(destIn, "biomni-genes.txt")).catch(() => undefined);
    await copyFile(join(biomniDir, "addgene_grna_head.csv"), join(destIn, "biomni-grna.csv")).catch(() => undefined);
    await copyFile(join(biomniDir, "plentiCRISPR.fa"), join(destIn, "biomni-plentiCRISPR.fa")).catch(() => undefined);
    await writeFile(
      join(workDir, "out", "demo-note.txt"),
      "explicit mouse demo inputs (useDemoData=true) plus Biomni bundled snippets under data/demo/biomni/\n",
    );
  } catch {
    await writeBlob([userId, projectId, "demo", "placeholder.txt"], "missing demo");
  }
}

export async function syncJob(jobId: string) {
  await tickWatchdog(jobId);
  const job = await prisma.job.findUnique({ where: { id: jobId }, include: { bill: true, plan: true } });
  if (!job) throw new Error("job missing");
  if (["completed", "failed", "paused_forfeit", "cancelled"].includes(job.status)) return job;

  const meta = parseWorkflowMeta(job.workflowMetaJson);
  const planParams = job.plan ? (JSON.parse(job.plan.paramsJson || "{}") as Record<string, unknown>) : {};
  const hasChainSteps = Array.isArray(planParams.chainSteps) && planParams.chainSteps.length > 0;
  if (
    meta.orchestration &&
    job.adapter === "biogenius" &&
    (job.pipelineId === "biogenius-v1" || hasChainSteps)
  ) {
    const lease = await claimBiogeniusLease(job.id);
    if (!lease) {
      return prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true, plan: true } });
    }
    const taskId = String(planParams.taskId || job.externalId.replace(/^biogenius-/, "") || job.id).slice(0, 24);
    const files = Array.isArray(planParams.files) ? (planParams.files as string[]) : [];
    const workDir = jobWorkDir(job.userId, job.projectId, job.id);
    try {
      await advanceBiogeniusOrchestration({
        jobId: job.id,
        userId: job.userId,
        taskId,
        workDir,
        files,
        confirmToken: meta.confirmToken || "",
      });
    } finally {
      await releaseBiogeniusLease(job.id, lease);
    }
    return prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true, plan: true } });
  }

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
        } else if (job.pipelineId === "bulk-rnaseq-fastq-v1") {
          await runBulkRnaseqFastqLocal({ workDir, onLog: () => undefined });
        } else if (job.pipelineId === "plot-agent-v1") {
          const src = join(workDir, "in", "table.tsv");
          const text = await readFile(src, "utf8");
          await runPlotIsolated({ kind: "volcano", sourceText: text, workDir, outDir: join(workDir, "out") });
        } else {
          await runPipelineStub({ pipelineId: job.pipelineId, workDir });
        }
      } catch {
        /* fixture best-effort */
      }
    }
    if (job.adapter === "tianhe-yh" && adapter.stageOut) {
      await adapter.stageOut({
        userId: job.userId,
        jobId: job.id,
        projectId: job.projectId,
        pipelineId: job.pipelineId,
        workDir,
      });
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
    await prisma.job.update({
      where: { id: job.id },
      data: { status: "completed", workflowStage: shortPathCompletedStage() },
    });
    if (job.planId) {
      await prisma.analysisPlan.update({
        where: { id: job.planId },
        data: { workflowStage: shortPathCompletedStage() },
      });
    }
    await indexOutputs(job.userId, job.projectId, job.id);
  } else if (st.status === "failed" || st.status === "cancelled") {
    const revise = job.adapter === "biogenius";
    await prisma.job.update({
      where: { id: job.id },
      data: {
        status: st.status,
        workflowStage: revise ? "revise_draft" : job.workflowStage,
        logTail: st.logTail,
        endedAt: new Date(),
        error: st.status,
      },
    });
    if (revise && job.planId) {
      await prisma.analysisPlan.update({
        where: { id: job.planId },
        data: { status: "draft", workflowStage: "revise_draft" },
      });
    }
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

/**
 * Serialize gateway phase transitions across the worker and browser polling.
 * A lease expires after a process crash so a later worker can resume the task.
 */
async function claimBiogeniusLease(jobId: string): Promise<string | null> {
  const token = nanoid(24);
  const now = new Date();
  const until = new Date(now.getTime() + 15 * 60 * 1000);
  const claimed = await prisma.job.updateMany({
    where: {
      id: jobId,
      adapter: "biogenius",
      status: { in: ["queued", "running"] },
      OR: [{ workerLeaseUntil: null }, { workerLeaseUntil: { lt: now } }],
    },
    data: { workerLeaseUntil: until, workerLeaseToken: token },
  });
  return claimed.count === 1 ? token : null;
}

async function releaseBiogeniusLease(jobId: string, token: string) {
  await prisma.job.updateMany({
    where: { id: jobId, workerLeaseToken: token },
    data: { workerLeaseUntil: null, workerLeaseToken: null },
  });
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
