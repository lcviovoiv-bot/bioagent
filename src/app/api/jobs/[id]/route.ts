import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { cancelJob, syncJob } from "@/lib/hpc/jobs";
import { prisma } from "@/lib/db";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  const job = await prisma.job.findFirst({ where: { id, userId } });
  if (!job) return NextResponse.json({ error: "not found" }, { status: 404 });
  const synced = await syncJob(id);
  return NextResponse.json({ job: synced });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  const job = await cancelJob(id, userId);
  return NextResponse.json({ job });
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  const owned = await prisma.job.findFirst({ where: { id, userId } });
  if (!owned) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = (await req.json()) as { forceAccruedFen?: number };
  if (typeof body.forceAccruedFen === "number") {
    if (process.env.NODE_ENV === "production") {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    await prisma.job.update({
      where: { id: owned.id },
      data: { forceAccruedFen: body.forceAccruedFen },
    });
  }
  const { tickWatchdog } = await import("@/lib/billing/watchdog");
  await tickWatchdog(id);
  const job = await prisma.job.findFirst({ where: { id, userId }, include: { bill: true } });
  return NextResponse.json({ job });
}
