import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";

/** 项目重命名：只允许改自己的项目 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;

  const project = await prisma.project.findUnique({ where: { id } });
  if (!project || project.userId !== userId) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const body = (await req.json().catch(() => ({}))) as { name?: string };
  const name = (body.name ?? "").trim();
  if (!name) return NextResponse.json({ error: "name required" }, { status: 400 });
  if (name.length > 120) return NextResponse.json({ error: "name too long" }, { status: 400 });

  const updated = await prisma.project.update({ where: { id }, data: { name } });
  return NextResponse.json({ project: { id: updated.id, name: updated.name } });
}

/**
 * 删除项目：连带清理计划 / 作业 / 文件。
 * Job 与 AnalysisPlan 没有级联外键，必须先删，否则外键约束会挡住。
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;

  const project = await prisma.project.findUnique({ where: { id } });
  if (!project || project.userId !== userId) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  await prisma.$transaction([
    prisma.job.deleteMany({ where: { projectId: id } }),
    prisma.analysisPlan.deleteMany({ where: { projectId: id } }),
    prisma.projectFile.deleteMany({ where: { projectId: id } }),
    prisma.dataset.deleteMany({ where: { projectId: id } }),
    prisma.uploadSession.deleteMany({ where: { projectId: id } }),
    prisma.project.delete({ where: { id } }),
  ]);

  return NextResponse.json({ ok: true });
}
