/**
 * 侧栏子任务计数（对齐 INV-02 §1 E1-12 / §4 第 9 条）。
 *
 * 上游：
 *   total  = `descendant_count ?? child_count`
 *   active = `active_descendant_count ?? active_child_count`
 * 徽标 `data-testid="project-sidebar-task-children-count"`，进度文案键
 * `childTasksProgress{done,total}`。
 *
 * 为什么两套字段：`descendant_count` 是整棵树的规模（含孙代），`child_count` 是
 * 直接子会话数。老会话 / 未回填的行只有后者，所以必须 `??` 回落而不是相加 ——
 * 相加会把"整棵树 60 个"变成"120 个"。回落顺序不能反：`child_count` 一旦存在就
 * 拿它当总数，会把一个 60 成员的 swarm 显示成 9 个。
 *
 * 本文件纯函数、无依赖：侧栏是服务端渲染 + 客户端刷新的混合体，把判断放在这里
 * 才能被断言（仓库没有 DOM 测试基建）。
 */

/** 计数来源：会话行的四个计数字段（全部可缺省，老行只有后两个）。 */
export interface ChildCountSource {
  descendant_count?: number | null;
  child_count?: number | null;
  active_descendant_count?: number | null;
  active_child_count?: number | null;
}

export interface ChildCounts {
  /** 子任务总数（含后代）。 */
  total: number;
  /** 其中正在跑的。 */
  active: number;
}

/** 非负整数化：`null` / `undefined` / `NaN` / 负数一律 0（计数不参与业务判定，兜底即可）。 */
function asCount(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return Math.floor(numeric);
}

/**
 * `total = descendant_count ?? child_count`；`active = active_descendant_count ??
 * active_child_count`。
 *
 * `active` 额外夹到 `total` 以内：上游这两个数来自不同查询，存在短暂不一致的窗口
 * （descendant 已 +1、active 还没减）。显示"3/2"比显示"2/3"更像 bug，但前者是
 * 事实；所以我们不掩盖真实数字，只在**进度文案**里给出可读的 done（见下）。
 */
export function descendantCounts(source: ChildCountSource | null | undefined): ChildCounts {
  if (!source) return { total: 0, active: 0 };
  const total = asCount(source.descendant_count) ?? asCount(source.child_count) ?? 0;
  const active = asCount(source.active_descendant_count) ?? asCount(source.active_child_count) ?? 0;
  return { total, active };
}

export interface ChildTasksProgress {
  /** 已结束的子任务数。 */
  done: number;
  /** 子任务总数。 */
  total: number;
  /** 是否还有在跑的（侧栏据此决定要不要轮询）。 */
  active: number;
  /** 是否应该显示进度（总数 0 时不该出现"0/0"这种噪音）。 */
  visible: boolean;
}

/**
 * 进度文案的数据面：`childTasksProgress{done,total}`。
 *
 * `done = total - active`，下限 0。不用"完成计数"另开一个字段：上游只给了
 * 总数与活跃数，多算一个字段就会与它们漂移。
 */
export function childTasksProgress(source: ChildCountSource | null | undefined): ChildTasksProgress {
  const { total, active } = descendantCounts(source);
  const done = Math.max(0, total - active);
  return { done, total, active, visible: total > 0 };
}
