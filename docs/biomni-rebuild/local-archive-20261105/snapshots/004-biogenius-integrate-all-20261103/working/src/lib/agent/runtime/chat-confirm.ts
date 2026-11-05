import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { hashPlanInputs } from "./store";

export function biomniTaskIdempotencyKey(planId: string) {
  return `biomni-task:${planId}`;
}

/** The existing task-card approval delegates to the SAME runtime HTTP handlers.
 * No second scheduler, ledger, authentication bypass or synthetic approval.
 */
export async function confirmA1ChatPlan(req: Request, plan: {
  id: string; userId: string; projectId: string; conversationId: string | null;
  pipelineId: string; paramsJson: string; cpus: number; memMb: number; timeSec: number; estimateFen: number; sampleCount: number;
}, body: { useDemoData?: boolean; inputFileIds?: unknown; conversationId?: string; acknowledgedWarnings?: unknown }, options: { idempotencyKey?: string } = {}) {
  if (body.useDemoData || body.inputFileIds !== undefined) {
    return NextResponse.json({ error: "A1 仅执行已锁定输入；修改文件后请重新生成并锁定计划。", code: "a1_locked_inputs_required" }, { status: 409 });
  }
  if (body.conversationId !== undefined && body.conversationId !== plan.conversationId) return NextResponse.json({ error: "conversation_binding_mismatch" }, { status: 409 });
  const inputHash = await hashPlanInputs(plan);
  const request = (payload: unknown) => new Request(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(payload), signal: req.signal });
  const { POST: createRun } = await import("@/app/api/agent-runs/route");
  const isBiomni = (() => { try { return JSON.parse(plan.paramsJson || "{}").taskWorkflow === "biomni"; } catch { return false; } })();
  const key = isBiomni ? biomniTaskIdempotencyKey(plan.id) : options.idempotencyKey || `chat-a1:${plan.id}`;
  const created = await createRun(request({ projectId: plan.projectId, planId: plan.id, ...(plan.conversationId ? { conversationId: plan.conversationId } : {}), idempotencyKey: key }));
  if (!created.ok) return created;
  const data = await created.json() as { run: { id: string; status: string; inputHash: string } };
  if (data.run.inputHash !== inputHash) return NextResponse.json({ error: "plan_inputs_changed" }, { status: 409 });
  const revision = await prisma.agentPlanRevision.findFirst({ where: { runId: data.run.id }, orderBy: { revision: "desc" } });
  if (revision && revision.inputHash !== inputHash) return NextResponse.json({ error: "plan_inputs_changed" }, { status: 409 });
  if (!revision) return NextResponse.json({ error: "revision_not_found" }, { status: 409 });
  const budget = JSON.parse(revision.budgetJson) as { maxCostFen: number };
  if (budget.maxCostFen > plan.estimateFen) return NextResponse.json({ error: "a1_budget_requires_new_review" }, { status: 409 });
  if (data.run.status === "waiting_for_approval") {
    const { POST: approveRun } = await import("@/app/api/agent-runs/[id]/plans/[revision]/approve/route");
    const approved = await approveRun(request({ inputHash, budget, acknowledgedWarnings: body.acknowledgedWarnings ?? [] }), { params: Promise.resolve({ id: data.run.id, revision: String(revision.revision) }) });
    if (!approved.ok) return approved;
  }
  const run = await prisma.agentRun.findFirstOrThrow({ where: { id: data.run.id, userId: plan.userId } });
  if (!["queued", "running", "completed"].includes(run.status)) return NextResponse.json({ error: "a1_run_requires_review", status: run.status, runId: run.id }, { status: 409 });
  const job = run.billingJobId ? await prisma.job.findFirst({ where: { id: run.billingJobId, userId: plan.userId, projectId: plan.projectId, adapter: "agent-runtime" } }) : null;
  if (!job) return NextResponse.json({ error: "runtime_financial_binding_required" }, { status: 409 });
  // Match HPC confirmAndSubmit: hide the task-card after a funded runtime job exists.
  // Idempotent createRun still returns the prior run when plan is already confirmed.
  await prisma.analysisPlan.updateMany({
    where: { id: plan.id, userId: plan.userId, status: "locked" },
    data: { status: "confirmed", workflowStage: "execute" },
  });
  return NextResponse.json({ job, run, computeTarget: "agent-runtime" });
}
