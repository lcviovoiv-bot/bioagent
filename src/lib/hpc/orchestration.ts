import {
  biogeniusCheckStep,
  biogeniusConfirm,
  biogeniusDebugStep,
  biogeniusExecuteStep,
  biogeniusStatus,
} from "@/lib/biogenius/client";
import { prisma } from "@/lib/db";
import {
  appendProjectLog,
  assertCanAdvancePhase,
  markCheckFailed,
  parseWorkflowMeta,
  serializeWorkflowMeta,
  type StepCheckRecord,
  type WorkflowMeta,
} from "@/lib/workflow/stages";
import { syncRunAfterCheck, syncRunAfterExecute, syncRunFailed } from "@/lib/agent/run-sync";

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

  // Reassigned as durable PROJECT_LOG entries are appended per phase.
  let meta = parseWorkflowMeta(job.workflowMetaJson);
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
      // Durable PROJECT_LOG entry: a fresh session can see what ran and why it
      // failed without replaying the chat transcript.
      meta = appendProjectLog(meta, {
        step,
        phase: "execute",
        status: out.passed ? "passed" : "failed",
        summary: out.passed ? `第 ${step} 步执行完成` : `第 ${step} 步执行失败`,
      });
      if (!out.passed) {
        if (job.planId) {
          await syncRunFailed({ planId: job.planId, step, error: "execute failed" }).catch(() => undefined);
        }
        return failJob(input.jobId, job.planId, meta, step, "execute failed");
      }
      // The step really ran: read what it produced off disk and let the step's
      // acceptance criteria judge it. This is what moves the plan's runState.
      if (job.planId) {
        await syncRunAfterExecute({
          planId: job.planId,
          step,
          workDir: input.workDir,
        }).catch(() => undefined);
      }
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
      meta = appendProjectLog(meta, {
        step,
        phase: "debug",
        status: out.passed ? "passed" : "failed",
        summary: out.passed ? `第 ${step} 步排查无异常` : `第 ${step} 步排查发现问题`,
        evidence: out.passed ? undefined : "debug failed",
      });
      if (!out.passed) {
        if (job.planId) {
          await syncRunFailed({ planId: job.planId, step, error: "debug failed" }).catch(() => undefined);
        }
        return failJob(input.jobId, job.planId, meta, step, "debug failed");
      }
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
          const analysis = out.checkRecord?.analysis || "check failed";
          if (job.planId) {
            await syncRunFailed({
              planId: job.planId,
              step,
              error: `check failed: ${analysis}`,
            }).catch(() => undefined);
          }
          return failJob(
            input.jobId,
            job.planId,
            appendProjectLog(meta, {
              step,
              phase: "check",
              status: "failed",
              summary: `第 ${step} 步校验未通过`,
              evidence: analysis,
            }),
            step,
            "check failed",
          );
        }
        meta = appendProjectLog(meta, {
          step,
          phase: "check",
          status: "passed",
          summary: `第 ${step} 步校验通过`,
        });
        // External check passed, but the run only advances if the step's own
        // acceptance criteria also hold — that is the gate.
        if (job.planId) {
          await syncRunAfterCheck({
            planId: job.planId,
            step,
            passed: true,
            detail: out.checkRecord?.analysis,
            workDir: input.workDir,
          }).catch(() => undefined);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : "check failed";
        if (job.planId) {
          await syncRunFailed({ planId: job.planId, step, error: msg }).catch(() => undefined);
        }
        return failJob(
          input.jobId,
          job.planId,
          appendProjectLog(markCheckFailed(meta, step, msg), {
            step,
            phase: "check",
            status: "failed",
            summary: `第 ${step} 步校验异常`,
            evidence: msg,
          }),
          step,
          msg,
        );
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
