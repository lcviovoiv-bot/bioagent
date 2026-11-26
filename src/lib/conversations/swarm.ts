/**
 * Biomni Swarm 的会话契约（slice 1：字段形状 + 只读 child-tree）。
 *
 * 上游事实（证据：docs/biomni-parity/evidence-20261125/swarm/，
 * 提取点：chunks/3191 模块 30139 的 `code` 渲染器 `l === f.Iu`；哨兵模块 84755）：
 *
 *   - `agent_swarm` **只在位 true 时**出现在 create-session 请求体里
 *     （`...m?{agent_swarm:!0}:{}`），false 时键不存在；
 *   - 子任务不是独立实体，就是普通 session：`isSwarm = agent_swarm===true ||
 *     parent_session_id || descendant_count>0`（前端另有 `child_count` 回退）；
 *   - 执行树是只读端点 `GET /v2/agent/{sessionId}/child-tree`，返回
 *     `{ session_status, nodes[] }`，运行中 30s 轮询。
 *
 * 本模块只做纯函数：入参校验、状态映射、`isSwarm` 判定、节点视图。所有 DB
 * 访问留在路由里，测试据此不需要 Prisma。
 */

/**
 * 上游 `session_status` 的取值集合（chunks_lazy/8395 的状态映射表）：
 * `pending | queued | running | awaiting_input | completed | error | paused`。
 * `cancelled` 是我方 AgentRun 有、上游会话状态没有的终态，单列出来并当成
 * 终态处理，避免把它误映射成 `error`（用户主动取消不是失败）。
 */
export type SessionStatus =
  | "pending"
  | "queued"
  | "running"
  | "awaiting_input"
  | "completed"
  | "error"
  | "paused"
  | "cancelled";

/** 我方 AgentRun.status → 上游 session_status。未知状态一律 `pending`，不猜。 */
const RUN_STATUS: Record<string, SessionStatus> = {
  queued: "queued",
  approving: "running",
  running: "running",
  waiting_for_approval: "awaiting_input",
  execution_unknown: "running",
  completed: "completed",
  failed: "error",
  cancelling: "cancelled",
  cancelled: "cancelled",
};

/** 没有 run 的会话（纯对话线程）在上游视角是 `pending`，不是 `completed`。 */
export function sessionStatusOf(runStatus: string | null | undefined): SessionStatus {
  if (!runStatus) return "pending";
  return RUN_STATUS[runStatus] ?? "pending";
}

export type AgentSwarmInput =
  | { ok: true; value: boolean }
  | { ok: false; error: "invalid_agent_swarm" };

/**
 * create-session 的 `agent_swarm` 入参。
 *
 * 只接受 boolean 或缺失：缺失 = false（单会话语义）。字符串 "true"、1、null
 * 都是 400，不做隐式转换——上游是 `===!0` 的严格比较，这里保持同一口径。
 * 同时接受上游 wire 名 `agent_swarm` 与我方 camelCase `agentSwarm`；两者都
 * 出现时以 snake 为准（上游契约优先）。
 */
export function parseAgentSwarm(snake: unknown, camel: unknown): AgentSwarmInput {
  const raw = snake !== undefined ? snake : camel;
  if (raw === undefined) return { ok: true, value: false };
  if (typeof raw !== "boolean") return { ok: false, error: "invalid_agent_swarm" };
  return { ok: true, value: raw };
}

/** 上游 `isSwarm` 的最小同形态版本（含 `child_count` 回退是为了读旧载荷）。 */
export function isSwarmSession(session: {
  agentSwarm?: boolean | null;
  parentSessionId?: string | null;
  descendantCount?: number | null;
  childCount?: number | null;
}): boolean {
  if (session.agentSwarm === true) return true;
  if (session.parentSessionId) return true;
  const descendants = session.descendantCount ?? session.childCount ?? 0;
  return descendants > 0;
}

/** child-tree 的节点视图。字段名沿用上游 wire contract（snake_case）。 */
export type ChildTreeNode = {
  session_id: string;
  session_name: string | null;
  task_name: string | null;
  session_status: SessionStatus;
  parent_session_id: string | null;
  root_session_id: string | null;
  descendant_count: number;
  /**
   * 服务端已解析的 plan；上游任务树视图直接 `(0,Fs)(u.swarm_plan)` 消费它。
   * 本轮没有 plan 生成器，恒为 null（前端的 parsePlan 对 null 返回 null，
   * 不渲染图卡，也不会抛错）。
   */
  swarm_plan: unknown;
};

export type ChildTreeBody = {
  session_status: SessionStatus;
  nodes: ChildTreeNode[];
};

/**
 * 组装响应体。`session_status` 是**根会话**的状态：上游前端用它决定是否
 * 继续 30s 轮询；nodes 为空 + 根 completed 就是"树已收工且没有子任务"。
 */
export function childTreeBody(rootStatus: string | null | undefined, nodes: ChildTreeNode[]): ChildTreeBody {
  return { session_status: sessionStatusOf(rootStatus), nodes };
}

/**
 * 我把"从会话行构造节点"放在这里，路由只负责取数。`runStatus` 是该子会话
 * 最近一次 AgentRun 的状态；没有 run 就是 pending。
 *
 * `taskName` 是计划节点名（`SwarmMember.nodeName`），与 `session_name` 分开：
 * 上游这两个字段也不同义 —— `session_name` 是会话自己的名字（可带扇出后缀与
 * 轮次），`task_name` 是它在 `swarm_plan` 里的节点名。S2.1 起成员是真实会话，
 * 树因此第一次有节点可读；此时把 `task_name` 冒充成标题会让「同名节点有几个
 * 实例」无法回答。没有成员行时（非 swarm 的普通子会话）才回退到标题。
 */
export function toChildTreeNode(
  row: {
    id: string;
    title: string | null;
    parentSessionId: string | null;
    rootSessionId: string | null;
    descendantCount: number;
  },
  runStatus: string | null | undefined,
  taskName?: string | null,
): ChildTreeNode {
  return {
    session_id: row.id,
    session_name: row.title,
    task_name: taskName || row.title,
    session_status: sessionStatusOf(runStatus),
    parent_session_id: row.parentSessionId,
    root_session_id: row.rootSessionId,
    descendant_count: row.descendantCount,
    swarm_plan: null,
  };
}
