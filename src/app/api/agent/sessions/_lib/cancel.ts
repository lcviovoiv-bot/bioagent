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
 *
 * 两档之外还有一条**判据**（REA-2 / Q2B）：cancel 的语义不由 `force` 决定，而由
 * 「有没有活心跳」决定——
 *  * 有心跳（`heartbeat_alive:true`）→ 停在下一个 checkpoint，不写 `cancelCutoffAt`；
 *  * 无心跳（`heartbeat_alive:false`）→ `queued_run_cancelled:true`，落
 *    `cancelCutoffAt`，等价于上游「这个还没真正执行的 run 被取消」。
 * 心跳的"新鲜"判据复用 `runtime/event-stream.ts` 的 `tuning.heartbeatMs`，不另
 * 造常数：同一个部署里 SSE keepalive 与心跳判活必须一致。
 */
import { prisma } from "@/lib/db";
import { readEventTuning } from "@/lib/agent/runtime/event-stream";
import { markCancelCutoff, readPingedAtMs } from "./session-state";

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
  /** 会话还有活心跳（`AgentSessionState.pingedAt` 在 `heartbeatMs` 内刷新过）。 */
  heartbeat_alive: boolean;
  /** 口径同上游：`!heartbeat_alive`——没有活着 agent 时取消的是"还没真正执行的 run"。 */
  queued_run_cancelled: boolean;
  /** 无心跳分支落库的中断截止时间（ISO）；有心跳分支/未迁移时为 null。 */
  cancel_cutoff_at: string | null;
};

/**
 * 会话是否还有活心跳。
 *
 * 判据与 `agent-runs/[id]/events` 的 keepalive 完全一致：
 * `now - lastHeartbeat > tuning.heartbeatMs` 即陈旧。从来没 ping 过 = 没有心跳
 * （不能把"没有记录"当成"刚刚 ping 过"）。
 */
async function heartbeatAlive(conversationId: string, nowMs: number): Promise<boolean> {
  const pingedMs = await readPingedAtMs(conversationId);
  if (pingedMs === null) return false;
  return nowMs - pingedMs <= readEventTuning().heartbeatMs;
}

export async function cancelConversationRuns(input: {
  userId: string;
  conversationId: string;
  mode: CancelMode;
  now?: Date;
}): Promise<CancelOutcome> {
  const now = input.now ?? new Date();
  const alive = await heartbeatAlive(input.conversationId, now.getTime());

  const runs = await prisma.agentRun.findMany({
    where: { userId: input.userId, conversationId: input.conversationId },
    select: { id: true, status: true },
    orderBy: { createdAt: "desc" },
  });

  const terminal = new Set<string>(TERMINAL_RUN_STATUSES);
  const notStarted = new Set<string>(NOT_STARTED_RUN_STATUSES);

  const open = runs.filter((run) => !terminal.has(run.status));
  const skipped = runs.filter((run) => terminal.has(run.status)).map((run) => run.id);

  // 没有活心跳才落 `cancelCutoffAt`：有心跳分支停在 checkpoint，会话还能继续，
  // 写一个"中断截止"就是伪造事实。
  const cutOff = async (): Promise<string | null> =>
    alive ? null : markCancelCutoff(input.conversationId, now);
  const flags = { heartbeat_alive: alive, queued_run_cancelled: !alive };

  if (open.length === 0) {
    return { mode: input.mode, requested: [], forced: [], skipped, ...flags, cancel_cutoff_at: await cutOff() };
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
    ...flags,
    cancel_cutoff_at: await cutOff(),
  };
}
