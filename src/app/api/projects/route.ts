import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { resolveUserId } from "@/lib/auth";
import { COMING_SOON, PIPELINES } from "@/lib/pipelines/catalog";
import { ensureProject } from "@/lib/hpc/jobs";

export async function GET(req: Request) {
  const userId = (await resolveUserId(req))!;
  const project = await ensureProject(userId);
  const files = await prisma.projectFile.findMany({ where: { projectId: project.id }, orderBy: { createdAt: "desc" } });
  const plans = await prisma.analysisPlan.findMany({
    where: { projectId: project.id },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  return NextResponse.json({
    project,
    files,
    plans,
    pipelines: PIPELINES,
    comingSoon: COMING_SOON,
  });
}
