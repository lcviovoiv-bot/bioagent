import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { appendRunEvent, RUN_TERMINAL } from "@/lib/agent/runtime/store";
import { closeRuntimeBilling } from "@/lib/agent/runtime/billing";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const run = await prisma.agentRun.findFirst({ where: { id, userId } });
  if (!run) return NextResponse.json({ error: "run_not_found" }, { status: 404 });
  if (RUN_TERMINAL.has(run.status)) return NextResponse.json({ run, alreadyTerminal: true });
  const immediate = run.status === "waiting_for_approval" || run.status === "queued";
  await prisma.agentRun.update({ where: { id }, data: {
    cancelRequestedAt: run.cancelRequestedAt ?? new Date(),
    status: immediate ? "cancelled" : "cancelling",
    ...(immediate ? { endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null } : {}),
  } });
  if (immediate) await prisma.agentPlanRevision.updateMany({ where: { runId: id, status: "awaiting_approval" }, data: { status: "cancelled" } });
  if (immediate) await closeRuntimeBilling(id, "cancelled", req);
  await appendRunEvent(id, "cancel_requested", { immediate });
  if (immediate) await appendRunEvent(id, "cancelled", { reason: "user_request" });
  const updated = await prisma.agentRun.findFirstOrThrow({ where: { id, userId } });
  return NextResponse.json({ run: updated });
}
