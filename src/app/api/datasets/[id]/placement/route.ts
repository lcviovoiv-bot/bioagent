import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { choosePlacement } from "@/lib/hpc/placement";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  const dataset = await prisma.dataset.findFirst({
    where: { id, userId },
    include: { objects: { select: { uri: true, sizeBytes: true } } },
  });
  if (!dataset) return NextResponse.json({ error: "数据集不存在" }, { status: 404 });
  const url = new URL(req.url);
  const hpcAvailable = url.searchParams.get("hpcAvailable") !== "0";
  const queue = url.searchParams.get("queue") || undefined;
  const decision = choosePlacement(dataset.objects, { hpcAvailable, preferredQueue: queue });
  return NextResponse.json({
    datasetId: id,
    decision,
    objects: dataset.objects.length,
  });
}
