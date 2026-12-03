/**
 * 升级引导的统一入口契约（entryPoint）。
 *
 * 背景：上游把「为什么弹升级」编码成一个枚举，埋点与文案都靠它分流——
 * 免费档点 Swarm 时 `track("swarm_mode")` 后打开弹窗，`entryPoint: "swarm_mode"`，
 * 文案键是 `swarmMode` / `swarmModeBeta` / `swarmModeDescription` /
 * `swarmModeActiveTooltip` / `swarmModeUnlock` / `swarmModeUpgradeDescription`
 * （INV-02 §E1-9）。若每个触发点各写一套 `{reason}`、`{from}`、`{source}`，
 * 埋点表与文案表就再也对不上。
 *
 * 因此：**所有**升级入口只能出现在 `UPGRADE_ENTRY_POINTS` 里，跳转 URL 与埋点
 * 事件名都由 `entryPoint` 推导，不允许调用方自己拼。
 *
 * 这个模块是纯函数（无 React、无 DOM），服务端与客户端都能用，也能直接单测。
 */

export const UPGRADE_ENTRY_POINTS = [
  /** 免费档点 Swarm 开关（INV-02 的唯一实测入口） */
  "swarm_mode",
  /** 日额度到顶被硬阻断 */
  "daily_quota",
  /** 并发会话数到顶 */
  "concurrency_limit",
  /** 选了 Pro 才有的模型档位 */
  "model_profile",
  /** 想用预付额度包 */
  "prepaid_credits",
  /** 团队席位/集中管理 */
  "team_seat",
  /** 设置页主动升级 */
  "settings",
  /** 输入框里的能力提示 */
  "composer",
] as const;

export type UpgradeEntryPoint = (typeof UPGRADE_ENTRY_POINTS)[number];

export class UpgradeEntryPointError extends Error {
  constructor(readonly value: unknown) {
    super(`unknown_upgrade_entry_point:${String(value)}`);
    this.name = "UpgradeEntryPointError";
  }
}

export function isUpgradeEntryPoint(value: unknown): value is UpgradeEntryPoint {
  return typeof value === "string" && (UPGRADE_ENTRY_POINTS as readonly string[]).includes(value);
}

/**
 * 埋点事件名。
 *
 * `swarm_mode` 必须逐字等于上游的那个事件名（INV-02 §E1-1 的遥测白名单里有
 * `case "swarm_mode"`），其余入口按 `<entryPoint>_upgrade` 生成，保证「同一次
 * 点击只产生一个事件名」且新增入口不需要改埋点表。
 */
export function upgradeTrackEvent(entryPoint: UpgradeEntryPoint): string {
  if (!isUpgradeEntryPoint(entryPoint)) throw new UpgradeEntryPointError(entryPoint);
  return entryPoint === "swarm_mode" ? "swarm_mode" : `${entryPoint}_upgrade`;
}

/**
 * 升级页地址。`entry` 带上去，升级页才能回显「你是因为什么来的」，也才能
 * 在转化漏斗里分段。
 */
export function upgradeHref(entryPoint: UpgradeEntryPoint, opts: { cycle?: "monthly" | "annual" } = {}): string {
  if (!isUpgradeEntryPoint(entryPoint)) throw new UpgradeEntryPointError(entryPoint);
  const params = new URLSearchParams({ entry: entryPoint });
  if (opts.cycle) params.set("cycle", opts.cycle);
  return `/upgrade?${params.toString()}`;
}

/**
 * 文案键。键名与上游一致（`swarmMode*`），调用方只做 `t(key)` 查表。
 *
 * 刻意返回**键**而不是句子：中英文案在 i18n 表里，这里出现中文字面量等于又
 * 复制了一份翻译。
 */
export const UPGRADE_COPY_KEYS: Readonly<Record<UpgradeEntryPoint, string>> = {
  swarm_mode: "swarmMode",
  daily_quota: "dailyQuotaUpgrade",
  concurrency_limit: "concurrencyUpgrade",
  model_profile: "modelProfileUpgrade",
  prepaid_credits: "prepaidCreditsUpgrade",
  team_seat: "teamSeatUpgrade",
  settings: "settingsUpgrade",
  composer: "composerUpgrade",
};

export function upgradeCopyKeys(entryPoint: UpgradeEntryPoint): {
  title: string;
  description: string;
  action: string;
} {
  const base = UPGRADE_COPY_KEYS[entryPoint] ?? UPGRADE_COPY_KEYS.settings;
  return { title: base, description: `${base}Description`, action: `${base}Action` };
}

/**
 * Swarm 开关该不该弹升级。
 *
 * 逐个条件都来自实测行为，缺一不可：
 *  - `plan === "free"`：付费档本来就能用；
 *  - `!enterpriseDeployment`：企业部署不走自助定价（`enterpriseDeployment` 为
 *    构建期常量，见 INV-06 §1.8）；
 *  - `!swarmTask`：这个任务**已经在跑** swarm 时开关是锁死的，不是升级引导
 *    （INV-02 §E1-9 的 `swarmTask === true` 分支）。
 */
export function shouldPromptSwarmUpgrade(input: {
  plan: "free" | "pro" | "team";
  enterpriseDeployment: boolean;
  swarmTask: boolean;
}): boolean {
  return input.plan === "free" && !input.enterpriseDeployment && !input.swarmTask;
}

export type UpgradeIntent = {
  entryPoint: UpgradeEntryPoint;
  event: string;
  href: string;
};

/**
 * 一次点击产生的全部后果，收成一个对象：埋点、跳转、文案键都从它派生。
 * 调用方只 `track(intent.event)` 再 `router.push(intent.href)`。
 */
export function upgradeIntent(entryPoint: UpgradeEntryPoint): UpgradeIntent {
  return {
    entryPoint,
    event: upgradeTrackEvent(entryPoint),
    href: upgradeHref(entryPoint),
  };
}
