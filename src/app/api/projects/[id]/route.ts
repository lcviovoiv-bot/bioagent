import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { finalizeTerminalJob } from "@/lib/hpc/jobs";
import { resolveProjectAccess } from "@/lib/projects/access";

/** Jobs that still have live or billable work; deleting them would orphan HPC/ledger state. */
const ACTIVE_JOB_STATUSES = [
  "queued",
  "planning",
  "orchestrating",
  "running",
  "confirming",
  "staging_out",
  "needs_review",
];

/** 项目详情：可读即返回（归属人 / 成员 / 工作区可见），改与删仍各自闸门。 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  const access = await resolveProjectAccess(userId, id);
  if (!access || access.role === "none") return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json(
    {
      project: {
        id: access.project.id,
        name: access.project.name,
        workspaceAccess: access.project.workspaceAccess,
      },
      role: access.role,
      ownerUserId: access.project.userId,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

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
 * 删除项目：连带清理作业 / 文件。
 * Job 没有级联外键，必须先删，否则外键约束会挡住。
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;

  const project = await prisma.project.findUnique({ where: { id } });
  if (!project || project.userId !== userId) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const jobs = await prisma.job.findMany({
    where: { projectId: id },
    include: { bill: true },
  });
  const active = jobs.find((job) => ACTIVE_JOB_STATUSES.includes(job.status));
  if (active) {
    return NextResponse.json(
      { error: "project_has_active_job", jobId: active.id, status: active.status },
      { status: 409 },
    );
  }
  // Mirror conversation deletion: a terminal job can still hold a running
  // TaskBill/wallet freeze. Settle it before the cascade removes the bill.
  for (const job of jobs) {
    if (job.bill?.status === "running") await finalizeTerminalJob(job);
  }

  await prisma.$transaction([
    prisma.job.deleteMany({ where: { projectId: id } }),
    prisma.projectFile.deleteMany({ where: { projectId: id } }),
    prisma.dataset.deleteMany({ where: { projectId: id } }),
    prisma.uploadSession.deleteMany({ where: { projectId: id } }),
    prisma.project.delete({ where: { id } }),
  ]);

  return NextResponse.json({ ok: true });
}
