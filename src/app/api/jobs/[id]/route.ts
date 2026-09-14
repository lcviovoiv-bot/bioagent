import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { cancelJob, listJobOutputs, syncJob } from "@/lib/hpc/jobs";
import { prisma } from "@/lib/db";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = (await resolveUserId(req))!;
  const { id } = await ctx.params;
  const job = await prisma.job.findFirst({ where: { id, userId } });
  if (!job) return NextResponse.json({ error: "not found" }, { status: 404 });
  const synced = await syncJob(id);
  const outputs = await listJobOutputs(synced.userId, synced.projectId, synced.id);
  return NextResponse.json({ job: { ...synced, outputs } });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = (await resolveUserId(req))!;
  const { id } = await ctx.params;
  const job = await cancelJob(id, userId);
  return NextResponse.json({ job });
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = (await resolveUserId(req))!;
  const { id } = await ctx.params;
  const body = (await req.json()) as { forceAccruedFen?: number };
  if (typeof body.forceAccruedFen === "number") {
    await prisma.job.update({
      where: { id },
      data: { forceAccruedFen: body.forceAccruedFen },
    });
  }
  const { tickWatchdog } = await import("@/lib/billing/watchdog");
  await tickWatchdog(id);
  const job = await prisma.job.findFirst({ where: { id, userId }, include: { bill: true } });
  return NextResponse.json({ job });
}
