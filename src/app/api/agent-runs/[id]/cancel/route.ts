import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { appendRunEvent, RUN_TERMINAL } from "@/lib/agent/runtime/store";
import { closeRuntimeBilling } from "@/lib/agent/runtime/billing";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;

  // Retry when a worker or approval request wins the race after our read. Every
  // state transition is conditional on the state we observed, so a stale API
  // request cannot clear a newly claimed lease or overwrite a terminal result.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const run = await prisma.agentRun.findFirst({ where: { id, userId } });
    if (!run) return NextResponse.json({ error: "run_not_found" }, { status: 404 });
    if (RUN_TERMINAL.has(run.status)) return NextResponse.json({ run, alreadyTerminal: true });
    if (run.status === "cancelling") return NextResponse.json({ run, cancellationPending: true });

    const immediate = run.status === "waiting_for_approval" || run.status === "queued";
    const outcomeUnknown = run.status === "execution_unknown" || run.status === "funding_unknown";
    // During approval, funding can already be in flight. Record cancellation
    // intent and let the approval/funding owner perform compensation after it
    // knows whether a bill was created. Running work is settled by its worker
    // only after that worker confirms execution has stopped.
    const targetStatus = immediate ? "cancelled" : outcomeUnknown ? run.status : "cancelling";
    const now = new Date();
    const changed = await prisma.agentRun.updateMany({
      where: {
        id,
        userId,
        status: run.status,
        cancelRequestedAt: run.cancelRequestedAt,
        workerLeaseToken: run.workerLeaseToken,
      },
      data: {
        cancelRequestedAt: run.cancelRequestedAt ?? now,
        status: targetStatus,
        ...(immediate ? { endedAt: now, workerLeaseToken: null, workerLeaseUntil: null } : {}),
      },
    });
    if (changed.count !== 1) continue;

    if (immediate) {
      await prisma.agentPlanRevision.updateMany({ where: { runId: id, status: "awaiting_approval" }, data: { status: "cancelled" } });
    }
    await appendRunEvent(id, "cancel_requested", { immediate });
    if (immediate) {
      await appendRunEvent(id, "cancelled", { reason: "user_request" });
      await closeRuntimeBilling(id, "cancelled", req);
    }
    const updated = await prisma.agentRun.findFirstOrThrow({ where: { id, userId } });
    return NextResponse.json({ run: updated });
  }

  const latest = await prisma.agentRun.findFirst({ where: { id, userId } });
  if (!latest) return NextResponse.json({ error: "run_not_found" }, { status: 404 });
  if (RUN_TERMINAL.has(latest.status)) return NextResponse.json({ run: latest, alreadyTerminal: true });
  return NextResponse.json({ error: "cancel_race_retry" }, { status: 409 });
}
