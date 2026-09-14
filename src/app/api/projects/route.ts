import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { resolveUserId } from "@/lib/auth";
import { COMING_SOON, PIPELINES } from "@/lib/pipelines/catalog";
import { ensureProject } from "@/lib/hpc/jobs";

export async function GET(req: Request) {
  const userId = (await resolveUserId(req))!;
  const project = await ensureProject(userId);
  const files = await prisma.projectFile.findMany({ where: { projectId: project.id }, orderBy: { createdAt: "desc" } });
  const datasets = await prisma.dataset.findMany({
    where: { projectId: project.id },
    include: { objects: { orderBy: { createdAt: "asc" } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const plans = await prisma.analysisPlan.findMany({
    where: { projectId: project.id },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  return NextResponse.json({
    project,
    files,
    datasets: datasets.map((d) => ({
      ...d,
      objects: d.objects.map((o) => ({ ...o, sizeBytes: o.sizeBytes.toString() })),
    })),
    plans,
    pipelines: PIPELINES,
    comingSoon: COMING_SOON,
    dataGuidance: {
      preferred: "TB 级原始数据请在 Server 用 CLI 登记路径（不上传）",
      fallback: "必须入平台时用 CLI sync 直传对象存储",
      webLimit: "网页 ≤50MB",
    },
  });
}
