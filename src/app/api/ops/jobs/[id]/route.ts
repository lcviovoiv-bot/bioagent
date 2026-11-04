import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin, requireSuperAdmin } from "@/lib/auth";
import { tickWatchdog } from "@/lib/billing/watchdog";
import { ControlFreezeError, closeJobBill } from "@/lib/billing/plan-confirm-freeze";
import { ControlCallError, forfeitControlJob } from "@/lib/control/billing";
import { controlProxyEnabled } from "@/lib/control/config";
import { parseWorkflowMeta } from "@/lib/workflow/stages";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;
  if (process.env.NODE_ENV === "production" && process.env.OPS_TEST_HOOKS !== "1") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { forceAccruedFen?: number };
  const proxied = controlProxyEnabled();

  // Forfeit (the whole control-proxy branch) and forceAccruedFen both change
  // what the customer is billed. A normal admin may still tick the watchdog,
  // but billing edits need the super role — checked before the first write so
  // a rejected call leaves the job and its bill untouched.
  if (proxied || typeof body.forceAccruedFen === "number") {
    const superGate = await requireSuperAdmin(req);
    if (superGate instanceof NextResponse) return superGate;
  }

  if (proxied) {
    const actualFen =
      typeof body.forceAccruedFen === "number" && Number.isFinite(body.forceAccruedFen)
        ? Math.max(0, Math.round(body.forceAccruedFen))
        : 0;
    const local = await prisma.job.findUnique({ where: { id }, include: { bill: true } }).catch(() => null);
    const meta = parseWorkflowMeta(local?.workflowMetaJson);
    if (
      local?.bill &&
      (local.bill.billingAuthority === "control" || meta.billingAuthority === "control" || meta.controlBilled === true)
    ) {
      try {
        await closeJobBill({
          billId: local.bill.id,
          jobId: local.id,
          workflowMetaJson: local.workflowMetaJson,
          actualFen,
          note: "ops 熔断",
          mode: "forfeit",
        });
        await prisma.job.update({
          where: { id: local.id },
          data: { status: "paused_forfeit", endedAt: new Date() },
        });
        const job = await prisma.job.findUnique({ where: { id }, include: { bill: true } });
        return NextResponse.json({ job });
      } catch (e) {
        if (e instanceof ControlCallError || e instanceof ControlFreezeError) {
          return NextResponse.json({ error: e.message }, { status: e.status });
        }
        const message = e instanceof Error ? e.message : "forfeit failed";
        return NextResponse.json({ error: message }, { status: 502 });
      }
    }
    try {
      const job = await forfeitControlJob(id, actualFen);
      if (typeof body.forceAccruedFen === "number") {
        await prisma.opsAudit.create({
          data: {
            adminUserId: gate.admin.id,
            action: "forceAccruedFen",
            targetJobId: id,
            note: String(body.forceAccruedFen),
          },
        });
      }
      return NextResponse.json({ job });
    } catch (e) {
      if (e instanceof ControlCallError) {
        return NextResponse.json({ error: e.message }, { status: e.status });
      }
      throw e;
    }
  }
  const job = await prisma.job.findUnique({ where: { id } });
  if (!job) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (typeof body.forceAccruedFen === "number") {
    await prisma.job.update({
      where: { id: job.id },
      data: { forceAccruedFen: body.forceAccruedFen },
    });
    await prisma.opsAudit.create({
      data: {
        adminUserId: gate.admin.id,
        action: "forceAccruedFen",
        targetJobId: job.id,
        targetUserId: job.userId,
        note: String(body.forceAccruedFen),
      },
    });
  }
  await tickWatchdog(id);
  const updated = await prisma.job.findUnique({ where: { id }, include: { bill: true } });
  return NextResponse.json({ job: updated });
}
