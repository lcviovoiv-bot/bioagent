/**
 * swarm 开关的文案表（对齐 INV-02 §1 E1-9 的文案键）。
 *
 * 为什么不直接用 `src/lib/i18n/messages.ts`：那份 catalog 不在本轮的写入边界内
 * （它属于 i18n 线），而 E1-9 点名的六个键
 * `swarmMode` / `swarmModeBeta` / `swarmModeDescription` / `swarmModeActiveTooltip`
 * / `swarmModeUnlock` / `swarmModeUpgradeDescription` 必须**按这个名字**存在。
 *
 * 折中方案：把键名与中英文原文放在这里，键名逐字对齐上游；等 i18n 线把六条搬进
 * `messages.ts`，删掉本文件、把 `swarmCopy(key, locale)` 换成 `t(key)` 即可，
 * 组件不用动。这样既不越界改别人的文件，也不把中文硬编码进组件。
 *
 * 文案语义说明（避免翻译时走味）：
 * - `swarmModeBeta`：beta 标记，不是"beta 版功能"这种空话，而是告诉用户"会花钱、会慢"；
 * - `swarmModeActiveTooltip`：**锁死**状态的解释。开关锁死时必须说清"为什么点不动"，
 *   否则用户会以为按钮坏了；
 * - `swarmModeUpgradeDescription`：升级弹窗里的正文，说明免费档为什么不能开。
 */

export type SwarmCopyKey =
  | "swarmMode"
  | "swarmModeBeta"
  | "swarmModeDescription"
  | "swarmModeActiveTooltip"
  | "swarmModeUnlock"
  | "swarmModeUpgradeDescription";

type Copy = Record<SwarmCopyKey, string>;

const ZH: Copy = {
  swarmMode: "集群模式",
  swarmModeBeta: "Beta",
  swarmModeDescription: "把一个复杂任务拆成多个并行子任务，最后汇总成一份结果。",
  swarmModeActiveTooltip: "本任务已在集群模式中运行，无法切换。",
  swarmModeUnlock: "升级后可用",
  swarmModeUpgradeDescription: "集群模式会同时启动多个智能体，消耗更多额度，因此仅在付费档开放。",
};

const EN: Copy = {
  swarmMode: "Swarm mode",
  swarmModeBeta: "Beta",
  swarmModeDescription: "Split a complex task into parallel child tasks and combine the results.",
  swarmModeActiveTooltip: "This task is already running in swarm mode and cannot be switched.",
  swarmModeUnlock: "Available on paid plans",
  swarmModeUpgradeDescription:
    "Swarm mode starts several agents at once and spends more credits, so it is limited to paid plans.",
};

const TABLES: Record<string, Copy> = { zh: ZH, en: EN };

/** 取文案；未知语言回落中文（与 `LocaleProvider` 的默认一致）。 */
export function swarmCopy(key: SwarmCopyKey, locale: string | null | undefined): string {
  const table = TABLES[locale ?? "zh"] ?? ZH;
  return table[key] ?? ZH[key];
}

/** 升级弹窗的入口标识（E1-9 的 `entryPoint: "swarm_mode"`）。 */
export const SWARM_UPGRADE_ENTRY_POINT = "swarm_mode" as const;
/** 埋点事件名（E1-1 的遥测白名单里有 `case"swarm_mode"`）。 */
export const SWARM_TRACK_EVENT = "swarm_mode" as const;
