import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { finalizeTerminalJob } from "@/lib/hpc/jobs";
import { RUN_TERMINAL } from "@/lib/agent/runtime/store";
import { canManageProject, resolveProjectAccess } from "@/lib/projects/access";
import {
  decodeProjectSettings,
  encodeProjectSettings,
  parseProjectSettingsPatch,
} from "@/lib/projects/settings";
import { assertSameOrigin, settingsError } from "@/lib/settings/http";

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
  // 设置页三块（context / custom instructions / auto attached skills）跟着详情一起返回：
  // 上游 Settings → Projects 点进项目就是一个整页表单，没有必要再拆一个 GET。
  const settings = decodeProjectSettings(access.project);
  return NextResponse.json(
    {
      project: {
        id: access.project.id,
        name: access.project.name,
        description: access.project.description,
        workspaceAccess: access.project.workspaceAccess,
        ...settings,
      },
      role: access.role,
      ownerUserId: access.project.userId,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/**
 * 改名 + 项目设置三块。
 *
 * 只更新 body 里出现的字段：设置页三块各自自动保存，改名对话框只发 name，
 * 任何一次保存都不能把别的块覆盖成空值。
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;

  try { assertSameOrigin(req); } catch (error) { return settingsError(error); }
  const body = await req.json().catch(() => null);

  const data: {
    name?: string;
    context?: string;
    customInstructions?: string;
    autoSkillSlugs?: string;
  } = {};

  if (body && typeof body === "object" && "name" in body) {
    const name = typeof (body as { name?: unknown }).name === "string" ? (body as { name: string }).name.trim() : "";
    if (!name) return NextResponse.json({ error: "name required" }, { status: 400 });
    if (name.length > 120) return NextResponse.json({ error: "name too long" }, { status: 400 });
    data.name = name;
  }

  const parsed = parseProjectSettingsPatch(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const settingsData = encodeProjectSettings(parsed.value);
  if (settingsData.context !== undefined) data.context = settingsData.context;
  if (settingsData.customInstructions !== undefined) data.customInstructions = settingsData.customInstructions;
  if (settingsData.autoSkillSlugs !== undefined) data.autoSkillSlugs = settingsData.autoSkillSlugs;

  if (Object.keys(data).length === 0) return NextResponse.json({ error: "nothing to update" }, { status: 400 });

  return prisma.$transaction(async db => {
    const access = await resolveProjectAccess(userId, id, db);
    if (!access || !canManageProject(access.role)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const project = await db.project.update({
      where: { id },
      data,
      select: { id: true, name: true, description: true, context: true, customInstructions: true, autoSkillSlugs: true },
    });
    return NextResponse.json({ project: { ...project, ...decodeProjectSettings(project) } });
  });
}

/**
 * 删除项目：连带清理作业 / 文件。
 * Job 没有级联外键，必须先删，否则外键约束会挡住。
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;

  try { assertSameOrigin(req); } catch (error) { return settingsError(error); }
  const access = await resolveProjectAccess(userId, id);
  if (!access || !canManageProject(access.role)) {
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

  return prisma.$transaction(async db => {
    const current = await resolveProjectAccess(userId, id, db);
    if (!current || !canManageProject(current.role)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const otherTask = await db.conversation.findFirst({ where: { projectId: id, userId: { not: userId } }, select: { id: true } });
    const otherUpload = await db.uploadSession.findFirst({ where: { projectId: id, userId: { not: userId } }, select: { id: true } });
    // Legacy files are owned by the project's storage owner. Upload sessions preserve individual attribution.
    const ownerFiles = current.role === "admin" && await db.projectFile.findFirst({ where: { projectId: id }, select: { id: true } });
    if (otherTask || otherUpload || ownerFiles) {
      return NextResponse.json({ error: "project_has_other_members_content" }, { status: 409 });
    }
    const busyRun = await db.agentRun.findFirst({
      where: { projectId: id, OR: [
        { status: { notIn: [...RUN_TERMINAL] } }, { endedAt: null },
        { workerLeaseToken: { not: null }, workerLeaseUntil: { gt: new Date() } },
        { billingJobId: { not: null }, billingSettledAt: null },
      ] }, select: { id: true },
    });
    if (busyRun) return NextResponse.json({ error: "project_has_active_run" }, { status: 409 });
    const blocking = await db.job.findFirst({
      where: { projectId: id, OR: [{ status: { in: ACTIVE_JOB_STATUSES } }, { bill: { status: "running" } }] },
      select: { id: true, status: true },
    });
    if (blocking) return NextResponse.json({ error: "project_has_active_job", jobId: blocking.id, status: blocking.status }, { status: 409 });
    await db.job.deleteMany({ where: { projectId: id } });
    await db.projectFile.deleteMany({ where: { projectId: id } });
    await db.dataset.deleteMany({ where: { projectId: id } });
    await db.uploadSession.deleteMany({ where: { projectId: id } });
    await db.project.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  });
}
