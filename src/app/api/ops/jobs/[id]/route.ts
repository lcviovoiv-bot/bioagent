import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { tickWatchdog } from "@/lib/billing/watchdog";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;
  if (process.env.NODE_ENV === "production" && process.env.OPS_TEST_HOOKS !== "1") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const job = await prisma.job.findUnique({ where: { id } });
  if (!job) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = (await req.json()) as { forceAccruedFen?: number };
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
