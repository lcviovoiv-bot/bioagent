/**
 * A08 — 两个"偏好键"的键级语义（`notifications_enabled` / `swarm_mode_tried`）
 *
 * **为什么不新建 `/api/users/me/preferences` 路由**：PR #669（`feat/admin-user-surface-v2`）
 * 已实现该端点，字段模型是 `locale / timezone / theme / autoMode /
 * notifications{inApp,email,product} / defaultOrgId`（`src/lib/user/self-service/preferences.ts`）。
 * 再写一个同名路由就是重复造轮子，而且两套字段模型会打架（`theme: classic|modern`
 * vs `light|dark|system`）。所以本卡只提供**键级**语义，由 #669 的 PATCH 分支两行接入：
 *
 * ```ts
 * // #669 的 PATCH 里，allowed 白名单后面加：
 * const { patch: ext } = readExtensionPatch(body);
 * // 落库后再把 ext.notifications_enabled 折进 notifications、ext.swarm_mode_tried 交给 latch
 * ```
 *
 * 两个键的性质不一样，不能同等对待：
 *
 * - `notifications_enabled` 不是一个新列，而是 #669 `notifications` 三渠道的**主开关**：
 *   关 → 三渠道全关；开 → inApp/product 打开，**email 尊重用户原来的选择**
 *   （否则"打开总开关"会把用户特意关掉的邮件重新打开，属于越权默认）。
 * - `swarm_mode_tried` 是**行为标记**，不是用户开关：用户真的试用过集群后由入口写一次，
 *   之后**不可回退**（可回退的话"新手引导"会反复弹，比不记还烦人）。
 */
export type NotificationChannels = { inApp: boolean; email: boolean; product: boolean };

export type PreferenceExtensionPatch = {
  notifications_enabled?: boolean;
  swarm_mode_tried?: boolean;
};

/** 本卡负责的键；其余键属于 #669 的 preferences 文档，这里一律不碰。 */
export const EXTENSION_KEYS = ["notifications_enabled", "swarm_mode_tried"] as const;

/**
 * 总开关 → 三渠道。
 *
 * `false` 一律全关（主开关必须真的能关掉一切，否则"关通知"名不副实）；
 * `true` 只打开 inApp/product，email 保持 `current.email`。
 */
export function channelsForMasterSwitch(enabled: boolean, current: NotificationChannels): NotificationChannels {
  if (!enabled) return { inApp: false, email: false, product: false };
  return { inApp: true, email: current.email === true, product: true };
}

/** 三渠道 → 总开关：任一渠道开着，就算"通知已开启"。 */
export function masterSwitchFromChannels(channels: NotificationChannels): boolean {
  return channels.inApp === true || channels.email === true || channels.product === true;
}

/**
 * 从请求体摘出本卡负责的键。
 *
 * 只做"类型对不对"的判定：非布尔的键进 `invalid` 由调用方回 400；
 * **不在本卡职责内的键一律忽略**（它们是 #669 的字段，不该因为这里不认识就判错）。
 */
export function readExtensionPatch(body: Record<string, unknown>): {
  patch: PreferenceExtensionPatch;
  invalid: string[];
} {
  const patch: PreferenceExtensionPatch = {};
  const invalid: string[] = [];
  for (const key of EXTENSION_KEYS) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== "boolean") {
      invalid.push(key);
      continue;
    }
    patch[key] = body[key] as boolean;
  }
  return { patch, invalid };
}

/** 行为标记只增不减：已经为真就保持为真。 */
export function latchSwarmModeTried(current: boolean, next: boolean): boolean {
  return current === true || next === true;
}
