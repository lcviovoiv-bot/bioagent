import { prisma } from "@/lib/db";
import type { AgentRun } from "@prisma/client";

export type RunBudget = { cpuSeconds: number; memoryMb: number; maxToolCalls: number; maxCostFen: number };

/**
 * Drive an existing, unapproved run to `queued` without asking a human.
 *
 * Biomni's A1 has no plan-approval step: the request that drafted the plan is
 * the request that runs it. This helper therefore calls the SAME versioned
 * approval endpoint a task card calls — revision approval, input-hash binding,
 * scientific review, the funding freeze, the cancel fence and the model /
 * execution policy snapshots all still run inside their own transaction. Only
 * the *ask* disappears. It is not a second scheduler and never bypasses
 * `POST /api/agent-runs/[id]/plans/[revision]/approve`.
 *
 * The caller must already know the run is still `waiting_for_approval`: the
 * approval route re-checks that under its own locks and refuses anything else,
 * so a stale caller cannot revive a cancelled or funded run.
 */
export async function approveRunAndQueue(input: {
  request: Request;
  runId: string;
  inputHash: string;
  budget: RunBudget;
}): Promise<{ ok: true; run: AgentRun } | { ok: false; status: number; data: unknown }> {
  const initialRevision = await prisma.agentPlanRevision.findUnique({
    where: { runId_revision: { runId: input.runId, revision: 1 } },
    select: { planJson: true },
  });
  const snapshot = initialRevision ? JSON.parse(initialRevision.planJson) : null;
  if (snapshot?.requiresExplicitApproval === true) {
    return { ok: false, status: 409, data: { error: "a1_review_requires_explicit_approval" } };
  }
  const { POST: approveRun } = await import("@/app/api/agent-runs/[id]/plans/[revision]/approve/route");
  // The approval route sends its own body; drop the framing copied from the
  // caller's request so a stale content-length can never disagree with it. The
  // session cookie is what must survive.
  const headers = new Headers(input.request.headers);
  headers.delete("content-length");
  headers.delete("content-type");
  const approvalRequest = new Request(input.request.url, {
    method: "POST",
    headers,
    body: JSON.stringify({ inputHash: input.inputHash, budget: input.budget, acknowledgedWarnings: [] }),
  });
  const approved = await approveRun(approvalRequest, { params: Promise.resolve({ id: input.runId, revision: "1" }) });
  if (!approved.ok) return { ok: false, status: approved.status, data: await approved.json().catch(() => ({})) };
  const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: input.runId } });
  return { ok: true, run };
}
