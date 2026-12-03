/**
 * A08 — Changelog「已读」的本地集合语义（纯函数，可被浏览器直接引用）
 *
 * 逐字对齐 INV-07 §1.4c 的上游实现：
 *   `localStorage["dismissed-changelogs"]` = `changelog_id` 的 JSON 数组，
 *   写入时 `new Set([...prev, id])` 再 `.slice(-50)` —— 只保留最近 50 条，
 *   更旧的静默丢弃（丢掉的条目会再次自动弹出，这是上游已知副作用，此处保留）。
 *
 * 本模块**不 import 任何 node: 模块**，因此客户端组件可以安全复用同一份逻辑，
 * 服务端回执（receipts.ts）只是在其上加一层跨设备同步。
 */

export const DISMISSED_STORAGE_KEY = "dismissed-changelogs";
export const DISMISSED_LIMIT = 50;

function normalizeIds(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    const id = value.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    kept.push(id);
  }
  // 与上游一致：超出 50 条时保留**最后** 50 条。
  return kept.slice(-DISMISSED_LIMIT);
}

/** 容错解析：损坏的 JSON / 非数组 / 混杂类型一律降级为"没有任何已读记录"。 */
export function parseDismissed(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    return normalizeIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function serializeDismissed(ids: readonly string[]): string {
  return JSON.stringify(normalizeIds(ids));
}

/** 记住一条已读，返回新集合（不修改入参）。 */
export function rememberDismissed(existing: readonly string[], changelogId: string): string[] {
  return normalizeIds([...existing, changelogId]);
}

/** 合并本地与服务端回执（服务端更晚的记录不应被本地旧集合覆盖）。 */
export function mergeDismissed(local: readonly string[], remote: readonly string[]): string[] {
  return normalizeIds([...local, ...remote]);
}

export function isUnread(latestId: string | null | undefined, dismissed: readonly string[]): boolean {
  if (!latestId) return false;
  return !dismissed.includes(latestId);
}

/** 浏览器 localStorage 的最小结构（便于在 node 测试里注入假实现）。 */
export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function readDismissed(storage: StorageLike | null | undefined): string[] {
  if (!storage) return [];
  try {
    return parseDismissed(storage.getItem(DISMISSED_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function writeDismissed(storage: StorageLike | null | undefined, ids: readonly string[]): string[] {
  const next = normalizeIds(ids);
  if (!storage) return next;
  try {
    storage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式/配额满：本地写失败不能影响已读 UI，服务端回执仍可兜底。
  }
  return next;
}
