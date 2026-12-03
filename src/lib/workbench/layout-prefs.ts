import type { LayoutPanelKey } from "@/components/workbench/biomni/overlays";

/**
 * 顶部「布局」四个分区的显隐偏好。
 *
 * 实测问题（`notes-layout-persist`）：把「笔记」取消勾选后刷新页面，四个分区
 * 又全部回来了 —— 拖拽宽度会存（`useDragWidth` 的 storageKey），唯独显隐只有
 * 内存 state。这里补一份可预测、可单测的持久化：纯函数负责编解码，hook 负责
 * 读写 localStorage，读写失败一律回落默认值而不是抛错（无痕模式 / 配额满）。
 */
export const LAYOUT_PREFS_STORAGE_KEY = "bioagent.layout.panels.v1";

export type PanelVisibility = Record<LayoutPanelKey, boolean>;

/** 默认前四个分区全开，与 Biomni 右侧面板默认一致；集群默认关闭（见下）。 */
export const DEFAULT_PANEL_VISIBILITY: PanelVisibility = {
  todo: true,
  results: true,
  compute: true,
  notes: true,
  /**
   * 集群不默认占位：它是「开跑之后才存在」的支线，老任务与回放的布局因此不变。
   * 需要时由「布局」菜单或消息里的「按此计划开跑」显式打开（`setVisible("swarm", true)`）。
   */
  swarm: false,
};

/** 顺序即序列化顺序，保证同一份状态永远产出同一串字节（便于比对与断言）。 */
export const LAYOUT_PANEL_ORDER: readonly LayoutPanelKey[] = [
  "todo",
  "results",
  "compute",
  "notes",
  "swarm",
];

function isPanelKey(value: string): value is LayoutPanelKey {
  return (LAYOUT_PANEL_ORDER as readonly string[]).includes(value);
}

function parseFlag(raw: string): boolean | null {
  const v = raw.trim().toLowerCase();
  if (v === "1" || v === "true" || v === "on") return true;
  if (v === "0" || v === "false" || v === "off") return false;
  return null;
}

/**
 * `todo:1,results:1,compute:0,notes:0` → 对象。
 *
 * 容错口径（宁可回到默认，也不猜）：
 * - 空串 / null / 非字符串 → 全默认
 * - 未知键、非法取值 → 该键忽略
 * - 缺失的键 → 取默认值（老版本存过的旧键不会让新分区凭空消失）
 * - 重复键 → 后者覆盖前者
 */
export function parsePanelVisibility(raw: string | null | undefined): PanelVisibility {
  const next: PanelVisibility = { ...DEFAULT_PANEL_VISIBILITY };
  if (typeof raw !== "string" || raw.trim() === "") return next;
  for (const entry of raw.split(",")) {
    const idx = entry.indexOf(":");
    if (idx <= 0) continue;
    const key = entry.slice(0, idx).trim();
    if (!isPanelKey(key)) continue;
    const flag = parseFlag(entry.slice(idx + 1));
    if (flag === null) continue;
    next[key] = flag;
  }
  return next;
}

export function serializePanelVisibility(visible: Partial<PanelVisibility>): string {
  return LAYOUT_PANEL_ORDER.map((key) => {
    // 缺键按该分区的默认值写，否则「没传 swarm」会被写成 1，把默认关闭的分区打开。
    const on = visible[key] ?? DEFAULT_PANEL_VISIBILITY[key];
    return `${key}:${on ? "1" : "0"}`;
  }).join(",");
}

/** localStorage 形状（只取用到的那一个方法，测试可以直接塞一个假的）。 */
export type PrefStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

/** 读不回就返回默认值：布局偏好丢失不影响可用性，不值得冒泡成错误态。 */
export function readPanelVisibility(storage: PrefStorage | null | undefined): PanelVisibility {
  if (!storage) return { ...DEFAULT_PANEL_VISIBILITY };
  try {
    return parsePanelVisibility(storage.getItem(LAYOUT_PREFS_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_PANEL_VISIBILITY };
  }
}

/** 返回是否真正写成功，便于界面在无痕模式下提示「本次生效，刷新后恢复」。 */
export function writePanelVisibility(
  storage: PrefStorage | null | undefined,
  visible: Partial<PanelVisibility>,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(LAYOUT_PREFS_STORAGE_KEY, serializePanelVisibility(visible));
    return true;
  } catch {
    return false;
  }
}

/**
 * 已经回到默认（用菜单里的「恢复默认」置灰判据）。
 *
 * 不能再用「全是 true」：集群默认就是 false，全 true 反而是"被用户改过"。
 * 这里逐键对默认值比。
 */
export function isDefaultVisibility(visible: Partial<PanelVisibility>): boolean {
  return LAYOUT_PANEL_ORDER.every((key) => {
    const actual = visible[key] ?? DEFAULT_PANEL_VISIBILITY[key];
    return actual === DEFAULT_PANEL_VISIBILITY[key];
  });
}
