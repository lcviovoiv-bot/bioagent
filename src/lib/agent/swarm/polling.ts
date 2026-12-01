/**
 * swarm 前端轮询层：节奏、活跃判定、状态派生。
 *
 * 对齐 INV-02 §1 E1-4 与 §1 E1-7。这是本轮最关键的一条**协议**对齐：
 * 商业版的 swarm 面板数据不是 SSE，而是三个 React Query 查询按活跃度取
 * `refetchInterval`。做成 SSE 增量状态机「能力对等但协议不兼容，联调会全错」
 * （INV-02 §4 末尾那句话）。
 *
 * 本仓库没有 `@tanstack/react-query`（package.json 冻结），所以轮询由
 * `components/swarm/use-swarm-polling.ts` 自己实现；但**语义**必须与
 * React Query 的 `refetchInterval` 一致，因此这里所有 `refetchIntervalFor*`
 * 都返回 `number | false`：
 *   - `number` = 毫秒，下一拍在这个间隔后发；
 *   - `false` = 不轮询（React Query 里 `refetchInterval: false` 就是这个意思）。
 * 用 `null`/`0` 表达「不轮询」会在调用方诱发 `setTimeout(fn, 0)` 的忙循环。
 *
 * 全部纯函数：状态集合、派生规则、文案表都能被断言，不需要 DOM。
 */

/**
 * 活跃态集合。E1-4 的原始字面量：`new Set(["running","pausing","queued"])`。
 *
 * 为什么包含 `queued`：排队中的成员随时会变 `running`，不停轮询就永远看不到它开始。
 * 为什么包含 `pausing`：它是一个**过渡态**，自己会变成 `paused`，不轮询就停在那儿。
 */
export const ACTIVE_STATUSES: readonly string[] = ["running", "pausing", "queued"];

/** 子会话列表轮询间隔（E1-4：`useSessionChildren` → 5000）。 */
export const CHILDREN_POLL_INTERVAL_MS = 5_000;
/** 任务通道轮询间隔（E1-4：`useTaskChannel` → 10000）。 */
export const TASK_CHANNEL_POLL_INTERVAL_MS = 10_000;
/** 子会话树轮询间隔（E1-4：`useChildTaskTree` → 30000）。 */
export const CHILD_TREE_POLL_INTERVAL_MS = 30_000;

/** 三种可轮询数据面。名字与端点一一对应，便于日志与测试断言。 */
export type SwarmPollKind = "children" | "task-channel" | "child-tree";

/**
 * 一个会话节点上，轮询与状态派生真正会读的字段。
 *
 * 刻意与上游 session 对象同名（`session_status` / `review_status` /
 * `awaiting_input` / `background_activity`），因为 UI 文案与排序都按这套名字写的；
 * 我方 `/api/agent/[id]/child-tree` 也按这套名字吐（见 `reads.ts` 的头注释）。
 */
export interface SwarmSessionView {
  status: string;
  /** `session_status` 的上游同名位；缺省时按 `status` 处理。 */
  session_status?: string | null;
  review_status?: string | null;
  awaiting_input?: boolean | null;
  background_activity?: unknown;
  active_child_count?: number | null;
  waiting_on_agents?: boolean | null;
  background_work?: unknown;
}

/** 活跃态判定。非字符串一律不活跃，免得 `undefined` 被当成"正在跑"。 */
export function isActiveStatus(status: string | null | undefined): boolean {
  return typeof status === "string" && ACTIVE_STATUSES.includes(status);
}

/** E1-4：`hasActiveChildren = !r4.has(status) && (active_child_count>0 || waiting_on_agents)`。 */
export function hasActiveChildren(view: SwarmSessionView): boolean {
  if (isActiveStatus(view.status)) return false;
  const active = Number(view.active_child_count ?? 0);
  return (Number.isFinite(active) && active > 0) || view.waiting_on_agents === true;
}

/**
 * E1-4：`completedBgWork = status==="completed" && !!background_work`。
 *
 * 为什么单独一位：会话已完成、但后台还有 job/pipeline 在跑（上游那五类
 * `hpc_jobs / hpc_pipelines / processes / subagents / child_task_monitors`），
 * 这时候停下来轮询会让用户以为"已经全好了"。
 */
export function completedBackgroundWork(view: SwarmSessionView): boolean {
  const status = sessionStatusOf(view);
  return status === "completed" && Boolean(view.background_work);
}

/** 上游 `isActive = 活跃(status) || hasActiveChildren || completedBgWork`。 */
export function isActiveView(view: SwarmSessionView): boolean {
  return isActiveStatus(sessionStatusOf(view)) || hasActiveChildren(view) || completedBackgroundWork(view);
}

/** `session_status` 优先，缺省回落到 `status`（camelCase 世界里的同一个位）。 */
export function sessionStatusOf(view: SwarmSessionView): string {
  return (view.session_status ?? view.status ?? "").toString();
}

/**
 * 状态文案派生。**严格按 E1-7 的优先级**，第一条命中即返回：
 *
 *   awaiting_input → "awaiting"
 *   session_status === "running" → "running"
 *   review_status === "running" → "reviewing"
 *   session_status !== "error" && hasBg(background_activity) → "background"
 *   completed → "done" / error → "error" / paused|pausing → "paused" / queued → "queued"
 *   → "pending"
 *
 * 顺序不是"随便排的"：一个 `awaiting_input` 的会话其 `session_status` 仍是
 * `running`（它在等用户，不是没在跑），所以 awaiting 必须排在 running 之前，否则
 * 用户永远看不到"在等你"这个最需要行动的提示。`reviewing` 排在 `background`
 * 之前，因为科学评审是我们想让用户看见的、有意义的等待。`background` 排除
 * `error`，否则一个失败但还有残留后台任务的会话会被显示成"后台运行中"。
 */
export function deriveDisplayStatus(view: SwarmSessionView): string {
  if (view.awaiting_input) return "awaiting";
  const status = sessionStatusOf(view);
  if (status === "running") return "running";
  if (view.review_status === "running") return "reviewing";
  if (status !== "error" && hasBackgroundActivity(view.background_activity)) return "background";
  switch (status) {
    case "completed":
      return "done";
    case "error":
      return "error";
    case "paused":
    case "pausing":
      return "paused";
    case "queued":
      return "queued";
    default:
      return "pending";
  }
}

/**
 * 上游 `hasBg(background_activity)` 的等价判定：非空对象（且至少有一个非空数组 /
 * 真值）才算"有后台活动"。空对象 `{}` 是后端常见的"字段在但没内容"，不能算。
 */
export function hasBackgroundActivity(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>).some((item) => {
      if (item === null || item === undefined || item === false) return false;
      if (Array.isArray(item)) return item.length > 0;
      if (typeof item === "object") return Object.keys(item as Record<string, unknown>).length > 0;
      return true;
    });
  }
  return false;
}

/** E1-7 模块 41896 的英文文案表，逐字对应。 */
export const SWARM_STATUS_LABELS: Record<string, string> = {
  awaiting: "Awaiting your input",
  running: "Running",
  reviewing: "Scientific review running",
  background: "Background work running",
  done: "Completed",
  error: "Failed",
  paused: "Paused",
  queued: "Queued",
  pending: "Pending",
};

/** 状态文案；未知状态按 `pending` 的文案（不把裸码印给用户）。 */
export function statusLabel(displayStatus: string): string {
  return SWARM_STATUS_LABELS[displayStatus] ?? SWARM_STATUS_LABELS.pending;
}

/* ---------------------------------------------------------------- *
 * 三个 hook 的 refetchInterval 条件
 * ---------------------------------------------------------------- */

/**
 * `useSessionChildren`：只要任何一页里还有活跃的子会话就 5s 轮询。
 * 入参是"分页后的子会话数组"，与上游 `pages.some(children.some(isActive))` 一致——
 * 只看第一页会漏掉后面几页里正在跑的子任务。
 */
export function shouldPollChildren(pages: readonly (readonly SwarmSessionView[])[]): boolean {
  return pages.some((page) => page.some((child) => isActiveView(child)));
}

/**
 * `useTaskChannel`：`(tree_monitor || monitors.length > 0) && 10000`。
 *
 * `tree_monitor` 是布尔位（我方 `/task-channel` 就吐布尔，见 `reads.ts`）；上游可能是
 * 对象，所以这里对 object 也按"非空即可"处理——万一联调时对方吐对象，我方 UI 不会
 * 因为类型不同就停止轮询。
 */
export function shouldPollTaskChannel(channel: {
  tree_monitor?: boolean | object | null;
  monitors?: readonly unknown[] | null;
} | null | undefined): boolean {
  if (!channel) return false;
  const monitorOn =
    channel.tree_monitor === true ||
    (typeof channel.tree_monitor === "object" &&
      channel.tree_monitor !== null &&
      Object.keys(channel.tree_monitor).length > 0);
  const monitors = Array.isArray(channel.monitors) ? channel.monitors.length : 0;
  return monitorOn || monitors > 0;
}

/**
 * `useChildTaskTree`：根活跃或任一节点活跃时 30s 轮询。
 * `nodes` 缺失（还没拿到第一份快照）时不轮询——否则首帧就会开一个空转的定时器链。
 */
export function shouldPollChildTree(tree: {
  root?: SwarmSessionView | null;
  nodes?: readonly SwarmSessionView[] | null;
} | null | undefined): boolean {
  if (!tree) return false;
  if (tree.root && isActiveView(tree.root)) return true;
  return Array.isArray(tree.nodes) ? tree.nodes.some((node) => isActiveView(node)) : false;
}

/**
 * 一个 kind 的轮询间隔。`false` = 这一拍不要定时器（React Query 语义）。
 * 调用方拿到 `false` 后必须**清掉**已排的定时器，而不只是不再续期。
 */
export function refetchIntervalFor(
  kind: SwarmPollKind,
  view:
    | { pages: readonly (readonly SwarmSessionView[])[] }
    | { tree_monitor?: boolean | object | null; monitors?: readonly unknown[] | null }
    | { root?: SwarmSessionView | null; nodes?: readonly SwarmSessionView[] | null },
): number | false {
  switch (kind) {
    case "children":
      return shouldPollChildren((view as { pages: readonly (readonly SwarmSessionView[])[] }).pages)
        ? CHILDREN_POLL_INTERVAL_MS
        : false;
    case "task-channel":
      return shouldPollTaskChannel(view as { tree_monitor?: boolean | object | null; monitors?: readonly unknown[] | null })
        ? TASK_CHANNEL_POLL_INTERVAL_MS
        : false;
    case "child-tree":
      return shouldPollChildTree(view as { root?: SwarmSessionView | null; nodes?: readonly SwarmSessionView[] | null })
        ? CHILD_TREE_POLL_INTERVAL_MS
        : false;
    default:
      // 联合类型穷尽了；加这个分支是为了让新增 kind 时编译器/运行时都不会静默返回 undefined。
      return false;
  }
}
