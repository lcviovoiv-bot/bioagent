/**
 * 任务跨项目搬移的「容器已回收」闸门（对齐上游 `has_active_work`）。
 *
 * 上游侧栏任务菜单的源码（`DEEP-DIVE-20261124-auth-session.md` §4 逐字引用）：
 *   `? (r.has_active_work ? F("cannotMoveSandboxActive") : null)`
 * 即**状态是 `completed` 也不算完**：只要沙箱容器还活着就不许搬，提示
 * `cannotMoveSandboxActive`。我方没有沙箱容器句柄，等价物是「这个会话还有
 * 排队/运行中的 run，或它绑着的作业还没结束」——这两件事都会在旧项目目录下落盘，
 * 搬走项目就会把产物写到别的项目里。
 *
 * 抽成模块的理由：这条规则要在 PATCH 里执行，但测试不该为了它起 HTTP 服务。
 */
import { prisma } from "@/lib/db";

/**
 * `JobStatus` 里非终态的那四个（终态是 completed / failed / paused_forfeit / cancelled，
 * 见 `src/lib/hpc/types.ts`）。用枚举而不是「排除终态」，避免将来加状态时默认放过。
 */
export const MOVE_BLOCKING_JOB_STATUSES = [
  "queued",
  "running",
  "staging_out",
  "needs_review",
] as const;

export type ConversationMoveCheck =
  | { movable: true; projectId: string; changed: boolean }
  | { movable: false; reason: "cannot_move_sandbox_active" };

export async function checkConversationMove(input: {
  conversationId: string;
  destProjectId: string;
}): Promise<ConversationMoveCheck> {
  const current = await prisma.conversation.findUnique({
    where: { id: input.conversationId },
    select: { projectId: true, jobId: true },
  });
  if (current?.projectId === input.destProjectId) {
    return { movable: true, projectId: input.destProjectId, changed: false };
  }

  const activeRuns = await prisma.agentRun.count({
    where: { conversationId: input.conversationId, status: { in: ["queued", "running"] } },
  });
  const boundJob = current?.jobId
    ? await prisma.job.findUnique({ where: { id: current.jobId }, select: { status: true } })
    : null;
  const jobActive = boundJob ? (MOVE_BLOCKING_JOB_STATUSES as readonly string[]).includes(boundJob.status) : false;
  if (activeRuns > 0 || jobActive) return { movable: false, reason: "cannot_move_sandbox_active" };

  await prisma.conversation.update({
    where: { id: input.conversationId },
    data: { projectId: input.destProjectId, sharedWithProjectId: null },
  });
  return { movable: true, projectId: input.destProjectId, changed: true };
}
