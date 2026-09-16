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

export async function PATCH() {
  return NextResponse.json({ error: "forceAccruedFen moved to /api/ops/jobs/:id" }, { status: 410 });
}
