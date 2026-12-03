/**
 * A08 — `swarm_mode_tried` 的落地存储（与 `preference-extensions.ts` 的纯逻辑分开）
 *
 * 分开的原因很实际：纯逻辑要被**客户端组件**引用（面板要按总开关算渠道），
 * 而这里是 `node:fs` 落地存储，混在一个文件里会把服务端依赖打进客户端包。
 */
import { hashedKey, readStateJson, writeStateJson } from "@/app/api/account/_lib/server-store";
import { latchSwarmModeTried } from "./preference-extensions";

type StoredExtension = { swarm_mode_tried?: boolean; updated_at?: string };

const EXT_FILE = (userId: string) => ["preferences-ext", `${hashedKey(userId)}.json`];

export async function readSwarmModeTried(userId: string): Promise<boolean> {
  const stored = await readStateJson<StoredExtension>(EXT_FILE(userId));
  return stored?.swarm_mode_tried === true;
}

/**
 * 由集群入口在"用户真正跑过一次 swarm"时调用。
 *
 * 返回是否发生了状态变化，调用方据此决定要不要触发"新手引导已消失"的重渲染；
 * 重复调用是幂等的（已为真就不再写盘）。**不可传 false 回退**。
 */
export async function markSwarmModeTried(userId: string, now = new Date()): Promise<boolean> {
  const stored = (await readStateJson<StoredExtension>(EXT_FILE(userId))) ?? {};
  const next = latchSwarmModeTried(stored.swarm_mode_tried === true, true);
  if (stored.swarm_mode_tried === next) return false;
  await writeStateJson(EXT_FILE(userId), { ...stored, swarm_mode_tried: next, updated_at: now.toISOString() });
  return true;
}
