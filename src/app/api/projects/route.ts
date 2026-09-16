import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";
import { ensureProject } from "@/lib/hpc/jobs";
import { serializeFile } from "@/lib/uploads/session";

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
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
    files: files.map(serializeFile),
    datasets: datasets.map((d) => ({
      ...d,
      objects: d.objects.map((o) => ({ ...o, sizeBytes: o.sizeBytes.toString() })),
    })),
    plans,
    dataGuidance: {
      preferred: "TB 级原始数据请在 Server 用 CLI 登记路径（不上传）",
      fallback: "必须入平台时用 CLI sync 直传对象存储",
      webLimit: "网页按体积自动分流：≤50MB 直传 · 50MB–5GB 分片 · >5GB 对象存储多分片",
    },
  });
}
