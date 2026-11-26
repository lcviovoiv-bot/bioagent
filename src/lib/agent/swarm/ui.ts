/**
 * Swarm UI 的纯逻辑层。
 *
 * 组件只负责画，判断全部在这里：树怎么折、围栏怎么解析、能不能批准、成员怎么分组。
 * 本项目没有 DOM 快照测试的基建，把这些抽成纯函数，S6 的验收（approval 卡超上限不
 * 发请求、解析失败退回原文、树按 under/count/builds_on 正确分组）才能用断言锁住。
 */
import { effectiveCounts, parseSwarmPlan, type SwarmPlan } from "./plan";

/* ---------------------------------------------------------------- *
 * 计划树
 * ---------------------------------------------------------------- */

export interface PlanTreeDependency {
  name: string;
  /** `builds_on` 上的可读标签；没有就是 null。 */
  label: string | null;
}

export interface PlanTreeNode {
  name: string;
  kind: string;
  role: string | null;
  note: string | null;
  /** 节点自己声明的扇出数。 */
  count: number;
  /** 含祖先扇出的实际实例数（与 plan.ts 的 effectiveCounts 同口径）。 */
  effectiveCount: number;
  depth: number;
  /** 虚线依赖（`builds_on`），可能指向树外节点；渲染时按名字显示。 */
  dependencies: PlanTreeDependency[];
  children: PlanTreeNode[];
}

export interface PlanTree {
  roots: PlanTreeNode[];
  byName: Map<string, PlanTreeNode>;
  /** 先序拍平，供“按 plan 顺序分组”的面板使用。 */
  flat: PlanTreeNode[];
}

/**
 * 把计划折成层级树。
 *
 * 容错与读侧一致：`under` 指向不存在的节点、指向自己、或三节点成环时，该节点提到根，
 * 绝不递归到死。执行栈始终是平的（合同 §二），所以这里只决定**画法**。
 */
export function buildPlanTree(plan: SwarmPlan): PlanTree {
  const effective = effectiveCounts(plan);
  const byName = new Map<string, PlanTreeNode>();

  for (const task of plan.tasks) {
    byName.set(task.name, {
      name: task.name,
      kind: task.kind,
      role: task.role ?? null,
      note: task.note ?? null,
      count: task.count,
      effectiveCount: effective.get(task.name) ?? task.count,
      depth: 0,
      dependencies: task.builds_on.map((dep) => ({ name: dep.name, label: dep.label ?? null })),
      children: [],
    });
  }

  /** 解析父节点；悬空/自指/成环一律当作根。 */
  const parentOf = (name: string): string | null => {
    const task = plan.tasks.find((t) => t.name === name);
    const under = task?.under ?? null;
    if (!under || under === name || !byName.has(under)) return null;
    // 沿 under 链走一遍，超过节点数还在走就是环。
    const seen = new Set<string>([name]);
    let cursor: string | null = under;
    let steps = 0;
    while (cursor && steps <= plan.tasks.length) {
      if (seen.has(cursor)) return null;
      seen.add(cursor);
      cursor = plan.tasks.find((t) => t.name === cursor)?.under ?? null;
      steps += 1;
    }
    return under;
  };

  const roots: PlanTreeNode[] = [];
  for (const task of plan.tasks) {
    const node = byName.get(task.name)!;
    const parentName = parentOf(task.name);
    if (parentName) byName.get(parentName)!.children.push(node);
    else roots.push(node);
  }

  const setDepth = (node: PlanTreeNode, depth: number) => {
    node.depth = depth;
    for (const child of node.children) setDepth(child, depth + 1);
  };
  for (const root of roots) setDepth(root, 0);

  const flat: PlanTreeNode[] = [];
  const walk = (node: PlanTreeNode) => {
    flat.push(node);
    for (const child of node.children) walk(child);
  };
  for (const root of roots) walk(root);

  return { roots, byName, flat };
}

/* ---------------------------------------------------------------- *
 * ```swarm 围栏
 * ---------------------------------------------------------------- */

export interface ParsedSwarmFence {
  ok: boolean;
  plan: SwarmPlan | null;
  /** 原文；解析失败时调用方原样渲染代码块（上游容错就是这样）。 */
  raw: string;
}

/** ```swarm\n{...}\n``` —— 只剥一层围栏；内容本身必须过计划 schema。 */
const FENCE_RE = /^\s*```[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/;

/**
 * 解析消息里的 ```swarm 块。
 *
 * 入参可以是围栏内的 JSON，也可以是带围栏的整段（markdown 的 code 节点两种都能给到）。
 * 空块、坏 JSON、不符合计划的 JSON 一律 `ok:false`，`raw` 保留**原字符串**——
 * 调用方据此退回代码块，绝不显示半张卡片。
 */
export function parseSwarmFence(text: string): ParsedSwarmFence {
  const raw = typeof text === "string" ? text : "";
  const body = extractFenceBody(raw);
  if (!body.trim()) return { ok: false, plan: null, raw };
  const plan = parseSwarmPlan(body);
  if (!plan) return { ok: false, plan: null, raw };
  return { ok: true, plan, raw };
}

/** 围栏里真正的 JSON 文本；不是围栏就原样返回。 */
export function extractFenceBody(text: string): string {
  const match = FENCE_RE.exec(text);
  return match ? match[1] : text;
}

/* ---------------------------------------------------------------- *
 * 批准闸（前端侧的“不值得发请求”）
 * ---------------------------------------------------------------- */

/** 批准前的本地预检：与 `readApprove` 的 maxAgents 规则一致，避免必然 409 的请求。 */
export function canApprove(input: { maxAgents: number; cap: number }): boolean {
  const { maxAgents, cap } = input;
  if (!Number.isInteger(maxAgents) || maxAgents < 1) return false;
  if (!Number.isInteger(cap) || cap < 1) return false;
  return maxAgents <= cap;
}

/** steering 的生效轮次：不打断当前轮，下一轮读取（合同 §四）。 */
export function appliedRoundFor(round: number): number {
  return round + 1;
}

/* ---------------------------------------------------------------- *
 * 成员视图
 * ---------------------------------------------------------------- */

export interface SwarmMemberView {
  id: string;
  nodeName: string;
  ordinal: number;
  suffix: string;
  role: string;
  round: number;
  status: string;
  resultText: string;
  errorCode: string;
  startedAt?: string | null;
  finishedAt?: string | null;
}

export interface SwarmNodeGroup {
  /** 计划树里的节点；未在计划中的成员为 null。 */
  node: PlanTreeNode | null;
  nodeName: string;
  members: SwarmMemberView[];
}

export function memberFailed(member: Pick<SwarmMemberView, "status">): boolean {
  return member.status === "error";
}

/**
 * 按计划节点分组，组顺序跟计划先序；游离成员（历史计划改动/裁剪）单独成组放最后，
 * 不能因为一个陌生 nodeName 就把它们从面板里吞掉。
 */
export function groupMembersByNode(
  plan: SwarmPlan | null,
  members: readonly SwarmMemberView[],
  round?: number,
): SwarmNodeGroup[] {
  const filtered = typeof round === "number" ? members.filter((m) => m.round === round) : members;
  const tree = plan ? buildPlanTree(plan) : null;
  const groups = new Map<string, SwarmMemberView[]>();
  for (const member of filtered) {
    const list = groups.get(member.nodeName) ?? [];
    list.push(member);
    groups.set(member.nodeName, list);
  }

  const ordered: SwarmNodeGroup[] = [];
  const seen = new Set<string>();
  for (const node of tree?.flat ?? []) {
    const list = groups.get(node.name);
    if (!list?.length) continue;
    ordered.push({ node, nodeName: node.name, members: list });
    seen.add(node.name);
  }
  for (const [nodeName, list] of groups) {
    if (seen.has(nodeName)) continue;
    ordered.push({ node: null, nodeName, members: list });
  }
  return ordered;
}

export interface SwarmSummary {
  /** `done` 成员数：报告里「覆盖 N/M」的 N。 */
  covered: number;
  total: number;
  failed: number;
  /** 实际出现过的轮次（升序）。 */
  rounds: number[];
}

export function summariseSwarm(
  members: readonly SwarmMemberView[],
  rounds?: readonly { index: number }[],
): SwarmSummary {
  const covered = members.filter((m) => m.status === "done").length;
  const failed = members.filter(memberFailed).length;
  const roundSet = new Set<number>();
  for (const member of members) roundSet.add(member.round);
  for (const round of rounds ?? []) roundSet.add(round.index);
  return {
    covered,
    total: members.length,
    failed,
    rounds: [...roundSet].sort((a, b) => a - b),
  };
}
