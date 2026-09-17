import {
  biogeniusCheckStep,
  biogeniusConfirm,
  biogeniusDebugStep,
  biogeniusExecuteStep,
  biogeniusStatus,
} from "@/lib/biogenius/client";
import { prisma } from "@/lib/db";
import {
  assertCanAdvancePhase,
  markCheckFailed,
  parseWorkflowMeta,
  serializeWorkflowMeta,
  type StepCheckRecord,
  type WorkflowMeta,
} from "@/lib/workflow/stages";

/** Advance BioGenius L3 orchestration one phase if the prior gate passed. */
export async function advanceBiogeniusOrchestration(input: {
  jobId: string;
  userId: string;
  taskId: string;
  workDir: string;
  files: string[];
  confirmToken: string;
}): Promise<{ done: boolean; failed: boolean }> {
  const job = await prisma.job.findFirst({ where: { id: input.jobId, userId: input.userId } });
  if (!job || job.status === "completed" || job.status === "failed") {
    return { done: true, failed: job?.status === "failed" };
  }

  const meta = parseWorkflowMeta(job.workflowMetaJson);
  const st = await biogeniusStatus(input.taskId);
  const total = st.totalSteps || meta.totalSteps || 1;
  let step = meta.currentStep || 1;
  if (step < 1) step = 1;

  const steps: StepCheckRecord[] = [...(meta.steps || [])];
  const rec = steps.find((s) => s.step === step) || { step };

  const syncStepRec = () => {
    const idx = steps.findIndex((s) => s.step === step);
    if (idx >= 0) steps[idx] = rec;
    else steps.push(rec);
    meta.steps = steps;
  };

  try {
    if (!meta.confirmedAt) {
      await biogeniusConfirm({ taskId: input.taskId, confirmToken: input.confirmToken });
      meta.confirmedAt = new Date().toISOString();
    }

    if (rec.execute !== "passed") {
      assertCanAdvancePhase(meta, step, "execute");
      const out = await biogeniusExecuteStep({
        taskId: input.taskId,
        step,
        files: input.files,
        workDir: input.workDir,
      });
      rec.execute = out.passed ? "passed" : "failed";
      syncStepRec();
      if (!out.passed) return failJob(input.jobId, job.planId, meta, step, "execute failed");
    }

    if (rec.debug !== "passed") {
      assertCanAdvancePhase(meta, step, "debug");
      const out = await biogeniusDebugStep({
        taskId: input.taskId,
        step,
        files: input.files,
      });
      rec.debug = out.passed ? "passed" : "failed";
      syncStepRec();
      if (!out.passed) return failJob(input.jobId, job.planId, meta, step, "debug failed");
    }

    if (rec.check !== "passed") {
      assertCanAdvancePhase(meta, step, "check");
      try {
        const out = await biogeniusCheckStep({
          taskId: input.taskId,
          step,
          workDir: input.workDir,
        });
        rec.check = out.passed ? "passed" : "failed";
        syncStepRec();
        if (!out.passed) {
          return failJob(input.jobId, job.planId, markCheckFailed(meta, step, out.checkRecord?.analysis || "check failed"), step, "check failed");
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : "check failed";
        return failJob(input.jobId, job.planId, markCheckFailed(meta, step, msg), step, msg);
      }
    }

    syncStepRec();

    if (step < total) {
      const nextMeta: WorkflowMeta = {
        ...meta,
        steps,
        currentStep: step + 1,
        totalSteps: total,
        orchestration: true,
      };
      await prisma.job.update({
        where: { id: input.jobId },
        data: {
          workflowStage: "execute",
          workflowMetaJson: serializeWorkflowMeta(nextMeta),
          status: "running",
        },
      });
      return { done: false, failed: false };
    }

    await prisma.job.update({
      where: { id: input.jobId },
      data: {
        workflowStage: "completed",
        workflowMetaJson: serializeWorkflowMeta({ ...meta, steps, orchestration: true }),
        status: "completed",
        endedAt: new Date(),
      },
    });
    if (job.planId) {
      await prisma.analysisPlan.update({
        where: { id: job.planId },
        data: { workflowStage: "completed" },
      });
    }
    return { done: true, failed: false };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await prisma.job.update({
      where: { id: input.jobId },
      data: { status: "failed", error: msg, endedAt: new Date() },
    });
    return { done: true, failed: true };
  }
}

async function failJob(
  jobId: string,
  planId: string | null | undefined,
  meta: WorkflowMeta,
  step: number,
  error: string,
) {
  await prisma.job.update({
    where: { id: jobId },
    data: {
      status: "failed",
      workflowStage: "revise_draft",
      workflowMetaJson: serializeWorkflowMeta({ ...meta, currentStep: step }),
      error,
      endedAt: new Date(),
    },
  });
  if (planId) {
    await prisma.analysisPlan.update({
      where: { id: planId },
      data: { status: "draft", workflowStage: "revise_draft" },
    });
  }
  return { done: true, failed: true };
}
