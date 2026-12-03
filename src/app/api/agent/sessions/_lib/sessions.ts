/**
 * 会话（task）聚合的纯函数层：状态派生、序列化、分页、检索、状态汇总。
 *
 * 单独拎出来的理由和上游一致：状态是**派生**的，不是存的。上游 `displayStatus`
 * 的优先级（INV-02 §E1-4 / §E1-7）是
 *   awaiting_input > running > review_status=running > background > completed→done
 *   > error > paused/pausing→paused > queued > pending
 * 我方没有 review/background 这两态，于是塌缩成「归档 → 运行 → 排队 → 终态」。
 * 派生写在一处，列表、详情、侧栏徽标才不会各算各的。
 */

export const SESSION_STATUSES = ["pending", "queued", "running", "paused", "done", "error", "archived"] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

/** 与 `AgentRun.status` 的实际取值对齐（见 prisma/schema.prisma）。 */
const RUNNING_RUN_STATUSES = new Set(["running"]);
const QUEUED_RUN_STATUSES = new Set(["queued", "approving"]);

export type SessionSummary = {
  id: string;
  projectId: string | null;
  title: string;
  skill: string | null;
  status: SessionStatus;
  archived: boolean;
  visibility: string;
  forkedFromId: string | null;
  createdAt: string;
  lastRunId: string | null;
  /** 创建时透传的参数（model_profile / auto_mode / agent_swarm …），原样回显。 */
  options: Record<string, unknown>;
};

/**
 * 由「本次拉到的 run 状态集合」推出会话状态。
 *
 * 归档优先于一切：已归档的会话即使还有 run 在跑，列表里也不该显示成 running
 * （归档是用户的显式动作，run 是系统状态）。
 */
export function deriveSessionStatus(input: {
  archived: boolean;
  runStatuses: readonly string[];
}): SessionStatus {
  if (input.archived) return "archived";
  const statuses = input.runStatuses;
  if (statuses.some((status) => RUNNING_RUN_STATUSES.has(status))) return "running";
  if (statuses.some((status) => QUEUED_RUN_STATUSES.has(status))) return "queued";
  if (statuses.includes("paused") || statuses.includes("pausing")) return "paused";
  if (statuses.includes("error") || statuses.includes("failed")) return "error";
  if (statuses.length > 0) return "done";
  // 一个 run 都没有：线程已建立但还没跑过分析。
  return "pending";
}

export function isSessionStatus(value: unknown): value is SessionStatus {
  return typeof value === "string" && (SESSION_STATUSES as readonly string[]).includes(value);
}

export function parsePagination(
  params: URLSearchParams,
  defaults: { take: number; max: number },
): { take: number; skip: number } {
  const rawTake = Number(params.get("take") ?? params.get("limit") ?? defaults.take);
  const rawSkip = Number(params.get("skip") ?? params.get("offset") ?? 0);
  const take = Number.isFinite(rawTake) ? Math.min(Math.max(Math.trunc(rawTake), 1), defaults.max) : defaults.take;
  const skip = Number.isFinite(rawSkip) ? Math.max(Math.trunc(rawSkip), 0) : 0;
  return { take, skip };
}

export function parseBooleanFlag(value: string | null): boolean {
  return value === "1" || value === "true";
}

/**
 * 检索匹配：标题 / 技能 / 首条消息摘要。
 *
 * 故意做成纯函数而不是往 SQL 里塞 `LIKE`：SQLite 的 `LIKE` 对中文不分词，
 * 大小写与前后空格的行为又依赖 collation；这与「用户敲了什么就该命中什么」
 * 的直觉不一致。列表规模是单用户的会话，内存过滤足够。
 */
export function matchesSessionQuery(
  row: { title: string | null; skill: string | null; preview?: string | null },
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [row.title ?? "", row.skill ?? "", row.preview ?? ""].join("\n").toLowerCase();
  return haystack.includes(q);
}

export type StatusRollup = {
  total: number;
  active: number;
  running: number;
  queued: number;
  awaiting: number;
  archived: number;
  byStatus: Record<SessionStatus, number>;
};

/**
 * 多会话运行态汇总（上游 `/v2/agent/user/sessions/status` 的形状）。
 *
 * `active` = running + queued，是侧栏徽标要的那个数；`awaiting` 是「建了但还
 * 没跑过」的线程——把它算进 active 会让徽标一直亮着，所以单列。
 */
export function rollupSessionStatuses(statuses: readonly SessionStatus[]): StatusRollup {
  const byStatus = Object.fromEntries(SESSION_STATUSES.map((status) => [status, 0])) as Record<SessionStatus, number>;
  for (const status of statuses) byStatus[status] += 1;
  return {
    total: statuses.length,
    active: byStatus.running + byStatus.queued,
    running: byStatus.running,
    queued: byStatus.queued,
    awaiting: byStatus.pending,
    archived: byStatus.archived,
    byStatus,
  };
}
