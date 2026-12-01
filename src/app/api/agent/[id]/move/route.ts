import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireOwnedConversation } from "../../sessions/_lib/guard";
import { badRequest } from "../../sessions/_lib/guard";
import { resolveProjectAccess, canWriteProject } from "@/lib/projects/access";
import { MOVE_BLOCKING_JOB_STATUSES } from "@/lib/projects/task-move";

/**
 * `POST /api/agent/[id]/move` —— 把会话搬到另一个项目。
 *
 * 闸门与 `src/lib/projects/task-move.ts` 逐条一致（上游 `has_active_work`）：
 * 有排队/运行中的 run，或绑定的作业还没结束，就不许搬——搬走之后产物会写到
 * 新项目目录里，旧项目的交付清单会指向空。
 *
 * 不复用 `checkConversationMove` 的原因只有一条：那个函数把「搬」和「判定」
 * 焊在一起（直接 `prisma.conversation.update`），而 agent 命名空间下还要顺带
 * 校验目标项目权限并在响应里回显新项目。判定条件本身照抄，注释里指回原实现，
 * 免得两处条件漂移——真要改条件，两处一起改。
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const destProjectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
  if (!destProjectId) return badRequest("project_id_required");

  const access = await resolveProjectAccess(owned.userId, destProjectId);
  if (!access || !canWriteProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }

  if (owned.conversation.projectId === destProjectId) {
    return NextResponse.json({ moved: false, projectId: destProjectId, reason: "already_there" });
  }

  const activeRuns = await prisma.agentRun.count({
    where: { conversationId: id, status: { in: ["queued", "running"] } },
  });
  const job = await prisma.conversation.findFirst({ where: { id }, select: { jobId: true } });
  const boundJob = job?.jobId ? await prisma.job.findUnique({ where: { id: job.jobId }, select: { status: true } }) : null;
  const jobActive = boundJob ? (MOVE_BLOCKING_JOB_STATUSES as readonly string[]).includes(boundJob.status) : false;
  if (activeRuns > 0 || jobActive) {
    return NextResponse.json(
      { moved: false, error: "cannot_move_sandbox_active", activeRuns, jobActive },
      { status: 409 },
    );
  }

  await prisma.conversation.update({ where: { id }, data: { projectId: destProjectId } });
  return NextResponse.json({ moved: true, projectId: destProjectId });
}
