/**
 * A08 — Changelog 服务端已读回执（跨设备留痕）
 *
 * INV-07 §4-6：上游只有 localStorage，没有任何 "mark read / ack" 写路由，
 * 因此「清缓存 → 全部重弹」「换设备 → 重复弹」。我方保留本地集合为第一事实，
 * 额外落一份服务端回执：`last_read_at` + 最近 50 个 `changelog_id`。
 * 这不是通知已读语义（不能拿来做未读计数），只是**跨设备一致 + 合规留痕**。
 */
import { hashedKey, readStateJson, writeStateJson } from "@/app/api/account/_lib/server-store";
import { DISMISSED_LIMIT, rememberDismissed } from "./dismissed";

export type ChangelogReceipt = {
  last_read_at: string | null;
  dismissed_ids: string[];
  synced_at: string;
};

const EMPTY: ChangelogReceipt = { last_read_at: null, dismissed_ids: [], synced_at: new Date(0).toISOString() };
const DIR = ["changelog-receipts"];

function path(userId: string): string[] {
  return [...DIR, `${hashedKey(userId)}.json`];
}

export async function readReceipt(userId: string): Promise<ChangelogReceipt> {
  const stored = await readStateJson<Partial<ChangelogReceipt>>(path(userId));
  if (!stored) return { ...EMPTY };
  const ids = Array.isArray(stored.dismissed_ids)
    ? stored.dismissed_ids.filter((id): id is string => typeof id === "string").slice(-DISMISSED_LIMIT)
    : [];
  return {
    last_read_at: typeof stored.last_read_at === "string" ? stored.last_read_at : null,
    dismissed_ids: ids,
    synced_at: typeof stored.synced_at === "string" ? stored.synced_at : EMPTY.synced_at,
  };
}

/** 标记某条已读；重复标记保持幂等（集合语义），`last_read_at` 取最近一次。 */
export async function markRead(userId: string, changelogId: string, now = new Date()): Promise<ChangelogReceipt> {
  const current = await readReceipt(userId);
  const next: ChangelogReceipt = {
    last_read_at: now.toISOString(),
    dismissed_ids: rememberDismissed(current.dismissed_ids, changelogId),
    synced_at: now.toISOString(),
  };
  await writeStateJson(path(userId), next);
  return next;
}

/** 把本地集合整体上抬（换设备/清缓存后重新对齐），仍受 50 条上限约束。 */
export async function syncFromLocal(
  userId: string,
  localIds: readonly string[],
  now = new Date(),
): Promise<ChangelogReceipt> {
  const current = await readReceipt(userId);
  let ids = current.dismissed_ids;
  for (const id of localIds) ids = rememberDismissed(ids, id);
  const next: ChangelogReceipt = {
    last_read_at: current.last_read_at ?? now.toISOString(),
    dismissed_ids: ids,
    synced_at: now.toISOString(),
  };
  await writeStateJson(path(userId), next);
  return next;
}
