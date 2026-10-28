import type { Prisma, PrismaClient } from "@prisma/client";
import type { ConsoleMetric, ConsoleQuery } from "./console-types";

/** Only timestamp-derived duration; missing or inconsistent observations stay unknown. */
export function invocationDurationMs(startedAt: Date, endedAt: Date | null): number | null {
  if (!endedAt) return null;
  const duration = endedAt.getTime() - startedAt.getTime();
  return Number.isFinite(duration) && duration >= 0 ? duration : null;
}

/** Called only by the super-admin console. Counts are AgentRun records, never added to Job counts. */
export async function loadAgentRunQueueMetrics(db: PrismaClient, query: ConsoleQuery, now = new Date()): Promise<ConsoleMetric[]> {
  const where: Prisma.AgentRunWhereInput = {
    status: query.status || { in: ["queued", "running"] },
    ...(query.q ? { OR: [{ id: { contains: query.q } }, { engineVersion: { contains: query.q } }] } : {}),
  };
  const scoped = (extra: Prisma.AgentRunWhereInput): Prisma.AgentRunWhereInput => ({ AND: [where, extra] });
  const [total, queued, running, expired, cancelling, oldest] = await db.$transaction([
    db.agentRun.count({ where }),
    db.agentRun.count({ where: scoped({ status: "queued" }) }),
    db.agentRun.count({ where: scoped({ status: "running" }) }),
    db.agentRun.count({ where: scoped({ status: "running", workerLeaseUntil: { lte: now } }) }),
    db.agentRun.count({ where: scoped({ status: { notIn: ["completed", "failed", "cancelled"] }, cancelRequestedAt: { not: null } }) }),
    db.agentRun.findFirst({ where: scoped({ status: "queued", startedAt: null }), orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { createdAt: true } }),
  ]);
  const scope = "AgentRun；默认 queued/running，保留 status；搜索仅 id/engineVersion；全量累计，不受 days 约束，不与 Job 去重合计";
  const age = oldest ? now.getTime() - oldest.createdAt.getTime() : null;
  return [
    { label: "匹配 AgentRun", value: total, hint: scope },
    { label: "AgentRun queued", value: queued, hint: scope },
    { label: "AgentRun running", value: running, hint: scope },
    { label: "AgentRun 过期运行租约", value: expired, hint: `${scope}；running 且非空 leaseUntil <= ${now.toISOString()}；不代表已恢复` },
    { label: "AgentRun 待取消", value: cancelling, hint: `${scope}；未终结且 cancelRequestedAt 非空` },
    { label: "AgentRun 最早未启动排队年龄（秒）", value: age !== null && age >= 0 ? Math.floor(age / 1000) : null, hint: `${scope}；queued 且 startedAt 为空；无记录或未来时间为未知；观测于 ${now.toISOString()}` },
  ];
}
