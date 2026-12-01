/**
 * 会话级取消：`cancel` 与 `force-cancel` 的共用实现。
 *
 * 两档语义（对齐上游两个端点并存这件事本身）：
 *
 *  * **cancel（协作式）** —— 只置 `cancelRequestedAt`，把非终态 run 标成
 *    `cancelling`。worker 下一轮心跳看到标记才收尾，正在写的产物有机会落完、
 *    冻结的钱有机会按实际用量结算。这是默认动作。
 *  * **force-cancel（强制）** —— 队列里（`queued`/`approving`、尚未起跑）的 run
 *    直接判 `cancelled`，不再等 worker；已经在跑的仍然只能协作取消（进程在别人
 *    机器上，接口没有能力 kill），但会把状态推到 `cancelling` 并**明确回报**
 *    哪些是强制、哪些只是请求。
 *
 * 为什么不一刀切都判 `cancelled`：run 的计费与产物都挂在终态上，跳过 worker 直接
 * 落终态会留下未结清的冻结额，`runtime-watchdog` 之后还要再扫一遍。
 */
import { prisma } from "@/lib/db";

export const TERMINAL_RUN_STATUSES = ["completed", "failed", "cancelled", "execution_unknown", "funding_unknown"] as const;

/** 还没起跑的 run：可以被强制判死。 */
export const NOT_STARTED_RUN_STATUSES = ["queued", "approving"] as const;

export type CancelMode = "cooperative" | "force";

export type CancelOutcome = {
  mode: CancelMode;
  /** 收到取消请求的 run（含已在跑的）。 */
  requested: string[];
  /** 被直接判为 cancelled 的 run（仅 force）。 */
  forced: string[];
  /** 本来就已经结束的 run，未动。 */
  skipped: string[];
};

export async function cancelConversationRuns(input: {
  userId: string;
  conversationId: string;
  mode: CancelMode;
  now?: Date;
}): Promise<CancelOutcome> {
  const now = input.now ?? new Date();
  const runs = await prisma.agentRun.findMany({
    where: { userId: input.userId, conversationId: input.conversationId },
    select: { id: true, status: true },
    orderBy: { createdAt: "desc" },
  });

  const terminal = new Set<string>(TERMINAL_RUN_STATUSES);
  const notStarted = new Set<string>(NOT_STARTED_RUN_STATUSES);

  const open = runs.filter((run) => !terminal.has(run.status));
  const skipped = runs.filter((run) => terminal.has(run.status)).map((run) => run.id);
  if (open.length === 0) {
    return { mode: input.mode, requested: [], forced: [], skipped };
  }

  const forceIds = input.mode === "force" ? open.filter((run) => notStarted.has(run.status)).map((run) => run.id) : [];
  const cooperativeIds = open.map((run) => run.id).filter((runId) => !forceIds.includes(runId));

  if (forceIds.length) {
    await prisma.agentRun.updateMany({
      where: { id: { in: forceIds }, userId: input.userId, status: { in: [...NOT_STARTED_RUN_STATUSES] } },
      data: { status: "cancelled", cancelRequestedAt: now, endedAt: now },
    });
  }

  if (cooperativeIds.length) {
    await prisma.agentRun.updateMany({
      where: { id: { in: cooperativeIds }, userId: input.userId, status: { notIn: [...TERMINAL_RUN_STATUSES] } },
      data: { cancelRequestedAt: now, status: "cancelling" },
    });
  }

  return {
    mode: input.mode,
    requested: cooperativeIds,
    forced: forceIds,
    skipped,
  };
}
