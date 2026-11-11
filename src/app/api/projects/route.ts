import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { ensureProject } from "@/lib/hpc/jobs";
import { serializeFile } from "@/lib/uploads/session";
import { healAnalysisPlan } from "@/lib/plan/input-binding";

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const project = await ensureProject(userId);
  const projects = await prisma.project.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true },
  });
  // A task's results dock must not show every file the project ever collected.
  // Kernel results are stored under `out/<conversationId>/`, so a conversation
  // filter is a path prefix, not a new column.
  const conversationId = new URL(req.url).searchParams.get("conversationId");
  const scoped = Boolean(conversationId && /^[A-Za-z0-9_-]{1,64}$/.test(conversationId));
  const files = await prisma.projectFile.findMany({
    where: scoped
      ? { projectId: project.id, relPath: { contains: `/out/${conversationId}/` } }
      : { projectId: project.id },
    orderBy: { createdAt: "desc" },
  });
  const datasets = await prisma.dataset.findMany({
    where: { projectId: project.id },
    include: { objects: { orderBy: { createdAt: "asc" } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const planRows = await prisma.analysisPlan.findMany({
    where: { projectId: project.id },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  const healedPlans = await Promise.all(planRows.map((plan) => healAnalysisPlan(plan)));
  const plans = healedPlans.map((healed) => healed.plan);
  const inputBindingNotices = Object.fromEntries(
    healedPlans.filter((healed) => healed.notice).map((healed) => [healed.plan.id, healed.notice]),
  );
  return NextResponse.json({
    project,
    projects,
    files: files.map(serializeFile),
    datasets: datasets.map((d) => ({
      ...d,
      objects: d.objects.map((o) => ({ ...o, sizeBytes: o.sizeBytes.toString() })),
    })),
    plans,
    inputBindingNotices,
    dataGuidance: {
      preferred: "TB-level raw data: register Server/CLI paths (no upload)",
      fallback: "When platform ingest is required: CLI sync to object storage",
      webLimit: "Web auto-routes by size: <=50MB direct, 50MB-5GB chunked, >5GB multipart object storage",
    },
  });
}