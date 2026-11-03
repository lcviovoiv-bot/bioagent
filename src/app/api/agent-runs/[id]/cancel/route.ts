import {closeNoFundsQuota} from "@/lib/agent/runtime/runtime-no-funds-quota-close";
import { prepareNeverStartedCancellation } from "@/lib/agent/runtime/runtime-never-started-cancel";
import { closeGrantSql } from "@/lib/agent/runtime/runtime-billing-close-guard";
import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { appendRunEvent, RUN_TERMINAL } from "@/lib/agent/runtime/store";
import { closeRuntimeBilling } from "@/lib/agent/runtime/billing";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  const { id } = await ctx.params;

  // Retry when a worker or approval request wins the race after our read. Every
  // state transition is conditional on the state we observed, so a stale API
  // request cannot clear a newly claimed lease or overwrite a terminal result.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const run = await prisma.agentRun.findFirst({ where: { id, userId } });
    if (!run) return NextResponse.json({ error: "run_not_found" }, { status: 404 });
    if (RUN_TERMINAL.has(run.status)) return NextResponse.json({ run, alreadyTerminal: true });
    if (["queued","approving","cancelling"].includes(run.status)) {
      try {
        await prisma.$transaction(tx => closeNoFundsQuota(tx,id,userId,Date.now()));
        const completed=await prisma.agentRun.findFirstOrThrow({where:{id,userId}});
        return NextResponse.json({run:completed,cancellationPending:false});
      } catch { /* No-funds evidence is unavailable; preserve existing cancellation path. */ }
    }
    if (run.status === "cancelling") return NextResponse.json({ run, cancellationPending: true });

    if (run.status === "queued") {
      try {
        await prisma.$transaction(tx => prepareNeverStartedCancellation(closeGrantSql(tx),id,userId,Date.now()));
      } catch (error) {
        // Preserve queued CAS provenance: do not fabricate terminal evidence.
        const code=error instanceof Error && /^never_started_[a-z_]+$/.test(error.message) ? error.message : "never_started_unconfirmed";
        const pending=await prisma.agentRun.updateMany({where:{id,userId,status:"queued",cancelRequestedAt:run.cancelRequestedAt},data:{cancelRequestedAt:run.cancelRequestedAt ?? new Date(),errorCode:code}});
        if(!pending.count) continue;
        const current=await prisma.agentRun.findFirstOrThrow({where:{id,userId}});
        return NextResponse.json({run:current,cancellationPending:true,reason:code});
      }
      try { await closeRuntimeBilling(id,"cancelled",req); } catch { /* intent is durable; reconcile later */ }
      const current=await prisma.agentRun.findFirstOrThrow({where:{id,userId}});
      return NextResponse.json({run:current,cancellationPending:!current.billingSettledAt});
    }

    const immediate = run.status === "waiting_for_approval";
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
