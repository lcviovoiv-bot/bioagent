/**
 * swarm 只读数据面的纯逻辑（对齐 INV-02 §1 E1-3 / E1-4，§3 第 2 条的"未解"边界）。
 *
 * 商业版有 4 个只读端点 + 1 个列表端点 + 1 条匿名回放命名空间：
 *   `GET /v2/agent/{sid}/child-tree`、`/task-channel?before=`、
 *   `/swarm-workspace?path=`、`/swarm-workspace/url?key=&inline=`、
 *   `/children?limit=&skip`、`GET /v2/public/replays/{id}/swarm/{tree|channel}`。
 * 我方把**取数**留在 `read-store.ts`（可注入）、把**成形**全部放在这里（纯函数），
 * 路由只剩参数校验与鉴权。这样"契约对不对"可以脱离数据库与 Next 断言。
 *
 * ⚠️ 未解边界（INV-02 §3 第 2 条）：`task-channel` 的响应体 schema **未捕获**。
 * 只确定顶层有 `tree_monitor`（布尔/对象）与 `monitors[]`（数组，元素含可判活跃的
 * 状态）。下面的 `TaskChannelPage` 是本实现在此约束下的**最小自洽契约**：
 *   - `tree_monitor`: boolean（树还在变化时为 true）；
 *   - `monitors[]`: 每个"还有成员在跑"的节点一条；
 *   - `events[]` + `next_before` + `has_more`: 游标分页（`?before=`）。
 * 它不是上游已验证的结构，联调时若拿到真实载荷，**只改这一个文件**即可对齐；
 * 不要把一个未验证的猜测写进多个模块。
 *
 * 同理 `child-tree` 的节点字段名是"上游 session 对象 + 我方 member 账本"的合并，
 * 上游只确认了 `session_id` / `parent_session_id` 这两条边（§1 E1-3、§2 M3）。
 */
import {
  deriveDisplayStatus,
  isActiveStatus,
  type SwarmSessionView,
} from "./polling";

/** 会话行（`Conversation` 的最小投影）。 */
export interface SessionRow {
  id: string;
  userId: string;
  title: string | null;
  parentSessionId: string | null;
  rootSessionId: string | null;
  descendantCount: number;
  agentSwarm: boolean;
  /** `Conversation.context` 原文（JSON 字符串）；解析失败按空对象处理。 */
  context: string;
  createdAt: Date;
}

/** 成员行（`SwarmMember` 的最小投影）。 */
export interface MemberRow {
  conversationId: string;
  nodeName: string;
  ordinal: number;
  suffix: string;
  role: string;
  round: number;
  status: string;
  errorCode: string;
}

/** 一轮的名额与选择结果里，channel 需要展示的部分。 */
export interface RoundRow {
  index: number;
  status: string;
  note: string;
}

/** swarm run 行（`SwarmRun` 的最小投影）。 */
export interface RunRow {
  id: string;
  status: string;
  round: number;
  maxRounds: number;
  approvedAt: Date | null;
  goal: string;
  errorCode: string;
}

/** 黑板条目（`SwarmNote` 的最小投影），task-channel 的事件流来源。 */
export interface NoteRow {
  id: string;
  memberId: string | null;
  round: number;
  kind: string;
  key: string;
  text: string;
  createdAt: Date;
}

/**
 * `Conversation.context` 里我方/上游约定的会话状态位。
 *
 * 为什么状态位在 `context` 里：`prisma/schema.prisma` 是冻结区（本轮不加列），
 * 而 `Conversation` 没有 `session_status` / `review_status` / `awaiting_input`
 * 三列。`context` 是现成的 JSON 槽位，先读它；缺失时按成员账本派生（见
 * `deriveNodeStatus`）。等 prisma 列草案落地（`prisma/migrations-draft/A04.prisma.snippet`）
 * 再把读法切过去，届时只需改本函数。
 */
export interface SessionContext {
  session_status?: string;
  review_status?: string;
  awaiting_input?: boolean;
  background_activity?: unknown;
  background_work?: unknown;
  active_child_count?: number;
  waiting_on_agents?: boolean;
}

export function parseSessionContext(context: string | null | undefined): SessionContext {
  if (typeof context !== "string" || context.trim().length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(context);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const source = parsed as Record<string, unknown>;
  const out: SessionContext = {};
  if (typeof source.session_status === "string") out.session_status = source.session_status;
  if (typeof source.review_status === "string") out.review_status = source.review_status;
  if (typeof source.awaiting_input === "boolean") out.awaiting_input = source.awaiting_input;
  if (source.background_activity !== undefined) out.background_activity = source.background_activity;
  if (source.background_work !== undefined) out.background_work = source.background_work;
  if (typeof source.active_child_count === "number") out.active_child_count = source.active_child_count;
  if (typeof source.waiting_on_agents === "boolean") out.waiting_on_agents = source.waiting_on_agents;
  return out;
}

/**
 * 成员状态 → 会话状态词汇表的映射。
 *
 * 为什么必须映射：成员账本用的是 `queued|running|done|error|skipped`，而
 * `deriveDisplayStatus`（E1-7）只认 `running|completed|error|paused|queued`。
 * 不映射就会让一个 `done` 成员显示成 "Pending" —— 这是最容易被截图举报的 bug。
 *
 * `skipped` 折成 `completed` + `error_code: "skipped"`：会话状态里没有"跳过"这个词，
 * 但"跳过"不等于失败，硬折成 `error` 会让覆盖率统计把跳过算成失败。
 */
export function memberStatusToSessionStatus(status: string): string {
  switch (status) {
    case "queued":
      return "queued";
    case "running":
      return "running";
    case "done":
      return "completed";
    case "skipped":
      return "completed";
    case "error":
      return "error";
    default:
      // 不认识的状态按"还在跑"处理：让它继续被轮询，而不是永久停在一个假终态。
      return "running";
  }
}

/** 一个 child-tree 节点。字段名优先对齐上游 session 对象（`session_id` 等）。 */
export interface ChildTreeNode {
  session_id: string;
  session_name: string;
  parent_session_id: string | null;
  root_session_id: string | null;
  session_status: string;
  review_status: string | null;
  awaiting_input: boolean;
  background_activity: unknown;
  background_work: unknown;
  active_child_count: number;
  descendant_count: number;
  waiting_on_agents: boolean;
  /** 成员失败码；非成员节点为空串。 */
  error_code: string;
  /** 计划节点名（`swarm_plan.tasks[].name`）；根节点与游离会话为 null。 */
  task_name: string | null;
  /** 成员账本的原始一位（`queued|running|done|error|skipped`），非成员为 null。 */
  member_status: string | null;
  member: {
    node_name: string;
    ordinal: number;
    suffix: string;
    role: string;
    round: number;
  } | null;
  created_at: string;
}

export interface ChildTree {
  root: ChildTreeNode;
  nodes: ChildTreeNode[];
  /** 根节点的直接子会话数。 */
  active_child_count: number;
  descendant_count: number;
}

/** 从会话行 + 成员行派生一个节点。 */
export function nodeFromSession(
  row: SessionRow,
  member: MemberRow | null,
  activeChildCount: number,
): ChildTreeNode {
  const context = parseSessionContext(row.context);
  const derived = member ? memberStatusToSessionStatus(member.status) : "completed";
  // `context.session_status` 优先：它是会话自身的真实状态，成员账本是调度账本。
  // 两者短暂不一致是正常的（成员刚 done、会话还没收尾），显示会话自己的状态更诚实。
  const sessionStatus = context.session_status ?? derived;
  return {
    session_id: row.id,
    session_name: row.title ?? row.id,
    parent_session_id: row.parentSessionId,
    root_session_id: row.rootSessionId,
    session_status: sessionStatus,
    review_status: context.review_status ?? null,
    awaiting_input: context.awaiting_input === true,
    background_activity: context.background_activity ?? null,
    background_work: context.background_work ?? null,
    active_child_count: context.active_child_count ?? activeChildCount,
    descendant_count: row.descendantCount,
    waiting_on_agents: context.waiting_on_agents === true,
    error_code: member?.errorCode || "",
    task_name: member?.nodeName ?? null,
    member_status: member?.status ?? null,
    member: member
      ? {
          node_name: member.nodeName,
          ordinal: member.ordinal,
          suffix: member.suffix,
          role: member.role,
          round: member.round,
        }
      : null,
    created_at: row.createdAt.toISOString(),
  };
}

/** 节点 → 轮询层要判活跃的那个形状。 */
export function nodeAsView(node: ChildTreeNode): SwarmSessionView {
  return {
    status: node.session_status,
    session_status: node.session_status,
    review_status: node.review_status,
    awaiting_input: node.awaiting_input,
    background_activity: node.background_activity,
    background_work: node.background_work,
    active_child_count: node.active_child_count,
    waiting_on_agents: node.waiting_on_agents,
  };
}

/**
 * 成形整棵树。
 *
 * 只包含**属于这棵树**的会话（根 + `rootSessionId === root` 或
 * `parentSessionId` 指向树内节点）。调用方传进来的行若混了别人的东西，这里按
 * `parentSessionId` 可达性过滤掉——鉴权已经在路由做过，但"能读到"和"属于这棵树"
 * 是两件事，混进来会让 `descendant_count` 对不上。
 *
 * 顺序：按 `createdAt` 升序（父先于子），保证 UI 展开时父节点先出现。
 */
export function buildChildTree(input: {
  root: SessionRow;
  descendants: readonly SessionRow[];
  members: readonly MemberRow[];
}): ChildTree {
  const { root } = input;
  const memberBySession = new Map(input.members.map((member) => [member.conversationId, member]));
  const byId = new Map<string, SessionRow>();
  byId.set(root.id, root);
  for (const row of input.descendants) {
    if (row.id === root.id) continue;
    byId.set(row.id, row);
  }

  // 只保留从 root 沿 parentSessionId 可达的节点（防越权串树）。
  const reachable = new Set<string>([root.id]);
  const ordered = [...byId.values()]
    .filter((row) => row.id !== root.id)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of ordered) {
      if (reachable.has(row.id)) continue;
      const parent = row.parentSessionId;
      if (parent && reachable.has(parent)) {
        reachable.add(row.id);
        changed = true;
      }
    }
  }

  const nodes: ChildTreeNode[] = [];
  const childCount = new Map<string, number>();
  for (const row of ordered) {
    if (!reachable.has(row.id)) continue;
    const parent = row.parentSessionId ?? "";
    childCount.set(parent, (childCount.get(parent) ?? 0) + 1);
  }
  // 活跃子节点数：只有"子节点自己活跃"才算（`active_child_count` 的语义是
  // "还在动的直接子会话数"，不是"子节点总数"）。
  const activeChildCount = new Map<string, number>();
  for (const row of ordered) {
    if (!reachable.has(row.id)) continue;
    const member = memberBySession.get(row.id) ?? null;
    const view = nodeAsView(nodeFromSession(row, member, 0));
    if (!isActiveStatus(view.status) && view.awaiting_input !== true) continue;
    const parent = row.parentSessionId ?? "";
    activeChildCount.set(parent, (activeChildCount.get(parent) ?? 0) + 1);
  }

  for (const row of ordered) {
    if (!reachable.has(row.id)) continue;
    const member = memberBySession.get(row.id) ?? null;
    nodes.push(nodeFromSession(row, member, activeChildCount.get(row.id) ?? 0));
  }

  const rootNode = nodeFromSession(root, memberBySession.get(root.id) ?? null, activeChildCount.get(root.id) ?? 0);
  return {
    root: rootNode,
    nodes,
    active_child_count: childCount.get(root.id) ?? 0,
    descendant_count: nodes.length,
  };
}

/**
 * 树的活跃判定（供轮询层与本模块的 `tree_monitor` 共用）：
 * 根活跃，或任一节点活跃。
 */
export function treeIsActive(tree: ChildTree | null | undefined): boolean {
  if (!tree) return false;
  const active = (node: ChildTreeNode) =>
    isActiveStatus(nodeAsView(node).status) ||
    deriveDisplayStatus(nodeAsView(node)) === "running" ||
    deriveDisplayStatus(nodeAsView(node)) === "background";
  return active(tree.root) || tree.nodes.some(active);
}

/* ---------------------------------------------------------------- *
 * task-channel
 * ---------------------------------------------------------------- */

export interface TaskChannelEvent {
  id: string;
  at: string;
  kind: string;
  round: number;
  member_id: string | null;
  node_name: string;
  text: string;
  key: string;
}

export interface TaskChannelMonitor {
  node_name: string;
  session_id: string;
  round: number;
  member_status: string;
  /** 派生后的展示状态（E1-7 的十值词汇表）。 */
  display_status: string;
  counts: { total: number; running: number; queued: number; done: number; error: number; skipped: number };
}

export interface TaskChannelPage {
  /** 树本身还在变化（还有轮次/成员会新增）。布尔位，见文件头"未解"说明。 */
  tree_monitor: boolean;
  /** 还有成员在跑的节点；空数组 = 这一棵树此刻没有可观察的进展。 */
  monitors: TaskChannelMonitor[];
  /** 黑板事件，新 → 旧。 */
  events: TaskChannelEvent[];
  /** 下一页游标；没有更旧的事件时为 null。 */
  next_before: string | null;
  has_more: boolean;
}

/** 默认每页事件数。够铺满一个面板，又不至于让 10s 一次的轮询拖几百行。 */
export const TASK_CHANNEL_PAGE_SIZE = 50;
export const TASK_CHANNEL_MAX_PAGE_SIZE = 200;

/** 游标编码。用 `时间戳|id` 而不是 offset：事件是只追加的，offset 会随新事件漂移。 */
export function encodeCursor(at: Date, id: string): string {
  return `${at.getTime()}|${id}`;
}

export function decodeCursor(cursor: string | null | undefined): { at: number; id: string } | null {
  if (typeof cursor !== "string" || cursor.length === 0) return null;
  const separator = cursor.indexOf("|");
  if (separator <= 0) return null;
  const at = Number(cursor.slice(0, separator));
  const id = cursor.slice(separator + 1);
  if (!Number.isFinite(at) || at < 0 || !id) return null;
  return { at: Math.floor(at), id };
}

/**
 * 游标分页：`before=<cursor>` 表示"取比这个游标更旧的一页"。
 *
 * 非法游标**不报错**，退回第一页（最新一页）：轮询在客户端拼错游标时，用户看到的
 * 应该是"刷新到最新"，而不是一个永远 400 的面板。这条选择写在这里而不是路由里，
 * 免得两个调用点各选一次。
 */
export function paginateNotes(
  notes: readonly NoteRow[],
  options?: { before?: string | null; limit?: number },
): { events: TaskChannelEvent[]; next_before: string | null; has_more: boolean } {
  const requested = Number(options?.limit ?? TASK_CHANNEL_PAGE_SIZE);
  const limit = Number.isFinite(requested)
    ? Math.min(TASK_CHANNEL_MAX_PAGE_SIZE, Math.max(1, Math.floor(requested)))
    : TASK_CHANNEL_PAGE_SIZE;

  const newestFirst = [...notes].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
  const cursor = decodeCursor(options?.before);
  const filtered = cursor
    ? newestFirst.filter(
        (note) => note.createdAt.getTime() < cursor.at || (note.createdAt.getTime() === cursor.at && note.id < cursor.id),
      )
    : newestFirst;

  const page = filtered.slice(0, limit);
  const hasMore = filtered.length > page.length;
  const last = page[page.length - 1];
  const events = page.map((note) => ({
    id: note.id,
    at: note.createdAt.toISOString(),
    kind: note.kind,
    round: note.round,
    member_id: note.memberId,
    // 节点名由调用方（buildTaskChannel）补齐；这里留空串由上层填。
    node_name: "",
    text: note.text,
    key: note.key,
  }));
  return { events, next_before: hasMore && last ? encodeCursor(last.createdAt, last.id) : null, has_more: hasMore };
}

/** run 状态 → `tree_monitor`。只有这些状态会让树继续变化。 */
export const TREE_MONITOR_STATUSES: readonly string[] = ["planning", "running", "synthesizing"];

/**
 * 一个节点里所有成员 → 一个展示状态。
 *
 * 口径：**只要还有一个成员在跑，这个节点就是在跑**（`running` 优先于 `queued`，
 * 再优先于终态）。理由与 E1-7 的优先级同源：用户看的是"这个节点还需要我关注吗"，
 * 9 个跑完 + 1 个还在跑，答案是"还在跑"。
 *
 * 逐成员覆盖（后写的赢）会让显示状态取决于成员行的顺序，那是最难复现的一类 bug。
 */
function aggregateDisplayStatus(counts: TaskChannelMonitor["counts"]): string {
  if (counts.running > 0) return "running";
  if (counts.queued > 0) return "queued";
  if (counts.error > 0) return "error";
  if (counts.done > 0 || counts.skipped > 0) return "done";
  return "pending";
}

/**
 * 成形 task-channel 一页。
 *
 * `monitors[]` 只放"还有成员在跑"的节点，这是刻意的：轮询条件是
 * `tree_monitor || monitors.length > 0`（E1-4），若把终态节点也放进去，一份跑完的
 * swarm 会永久 10s 轮询一次。终态的可见结果由 `child-tree`（终态不再轮询）与报告
 * 负责，"通道"本来就是看进展的。
 */
export function buildTaskChannel(input: {
  run: RunRow | null;
  members: readonly MemberRow[];
  notes: readonly NoteRow[];
  before?: string | null;
  limit?: number;
}): TaskChannelPage {
  const page = paginateNotes(input.notes, { before: input.before ?? null, limit: input.limit });
  const memberNode = new Map(input.members.map((member) => [member.conversationId, member.nodeName]));

  const monitors = new Map<string, TaskChannelMonitor>();
  for (const member of input.members) {
    const current = monitors.get(member.nodeName);
    const status = member.status;
    const counts = current?.counts ?? { total: 0, running: 0, queued: 0, done: 0, error: 0, skipped: 0 };
    counts.total += 1;
    if (status === "running") counts.running += 1;
    else if (status === "queued") counts.queued += 1;
    else if (status === "done") counts.done += 1;
    else if (status === "skipped") counts.skipped += 1;
    else counts.error += 1;
    const active = status === "running" || status === "queued";
    monitors.set(member.nodeName, {
      node_name: member.nodeName,
      session_id: member.conversationId,
      round: member.round,
      member_status: active ? status : current?.member_status ?? status,
      // 展示状态在聚合**之后**按计数派生（见下方 `aggregateDisplayStatus`）：
      // 逐成员覆盖会让"一个节点里 9 个 running + 1 个 done"显示成 done —— 只因为它
      // 恰好排在后面。这不是排序问题，是聚合口径问题。
      display_status: "",
      counts,
    });
  }
  for (const monitor of monitors.values()) {
    monitor.display_status = aggregateDisplayStatus(monitor.counts);
  }

  const activeMonitors = [...monitors.values()].filter(
    (monitor) => monitor.counts.running > 0 || monitor.counts.queued > 0,
  );

  return {
    tree_monitor: input.run ? TREE_MONITOR_STATUSES.includes(input.run.status) : false,
    monitors: activeMonitors,
    events: page.events.map((event) => ({
      ...event,
      node_name: event.member_id ? (memberNode.get(event.member_id) ?? "") : "",
    })),
    next_before: page.next_before,
    has_more: page.has_more,
  };
}

/* ---------------------------------------------------------------- *
 * children 列表（`?limit=&skip=`）
 * ---------------------------------------------------------------- */

export const CHILDREN_DEFAULT_LIMIT = 20;
export const CHILDREN_MAX_LIMIT = 100;

export interface ChildrenPage {
  children: ChildTreeNode[];
  limit: number;
  skip: number;
  /** 树内总数（不是本页条数）。 */
  total: number;
  has_more: boolean;
  next_skip: number | null;
}

/**
 * `GET /children?limit=&skip=` 的分页。
 *
 * 上游用 `limit`/`skip` 而不是游标（E1-3 端点表），所以这里也照抄 offset 语义。
 * `limit` 夹在 1..100：不夹上限时一个 `limit=100000` 就能把整棵树拉进内存。
 */
export function pageChildren(
  nodes: readonly ChildTreeNode[],
  options?: { limit?: number | string | null; skip?: number | string | null },
): ChildrenPage {
  const rawLimit = Number(options?.limit ?? CHILDREN_DEFAULT_LIMIT);
  const limit = Number.isFinite(rawLimit) ? Math.min(CHILDREN_MAX_LIMIT, Math.max(1, Math.floor(rawLimit))) : CHILDREN_DEFAULT_LIMIT;
  const rawSkip = Number(options?.skip ?? 0);
  const skip = Number.isFinite(rawSkip) && rawSkip > 0 ? Math.floor(rawSkip) : 0;
  const slice = nodes.slice(skip, skip + limit);
  const hasMore = skip + slice.length < nodes.length;
  return {
    children: [...slice],
    limit,
    skip,
    total: nodes.length,
    has_more: hasMore,
    next_skip: hasMore ? skip + slice.length : null,
  };
}

/* ---------------------------------------------------------------- *
 * 匿名回放投影
 * ---------------------------------------------------------------- */

/**
 * 匿名回放只暴露**终态** swarm 的 tree/channel（INV-02 §1 E1-3 的 public 命名空间）。
 *
 * 为什么必须终态：分享出去的是一个"结果"，不是"正在跑的账本"。让匿名者看到
 * 运行中的成员，等于把私有项目的实时进展广播出去；而且运行中的 tree 每 30s 变一次，
 * 分享页没有轮询语义，只会显示一份过期快照。未批准 / 运行中一律 404（不是 403）：
 * 404 不泄露"这条分享是不是一个 swarm"。
 */
export const REPLAY_TERMINAL_STATUSES: readonly string[] = ["done", "error", "cancelled"];

export function replayIsTerminal(run: RunRow | null | undefined): boolean {
  if (!run) return false;
  return REPLAY_TERMINAL_STATUSES.includes(run.status);
}

/** 回放视图：去掉只有登录态才该看到的调度位（round 上限、error_code 保留）。 */
export interface ReplayTree {
  root: ChildTreeNode;
  nodes: ChildTreeNode[];
  descendant_count: number;
  swarm: { status: string; round: number; goal: string };
}

export function projectReplayTree(tree: ChildTree, run: RunRow | null): ReplayTree {
  return {
    root: tree.root,
    nodes: tree.nodes,
    descendant_count: tree.descendant_count,
    swarm: {
      status: run?.status ?? "done",
      round: run?.round ?? 0,
      goal: run?.goal ?? "",
    },
  };
}

/**
 * 回放通道：只给最后一页事件，且**不带** `next_before` 之外的写语义。
 * 终态的 channel 不再变化，所以 `tree_monitor` 一律 false（分享页不该轮询）。
 */
export function projectReplayChannel(page: TaskChannelPage): TaskChannelPage {
  return { ...page, tree_monitor: false, monitors: [], next_before: null, has_more: false };
}
