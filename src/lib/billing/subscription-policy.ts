/**
 * Subscription plan limits —— 三层商业化口径的价目与上限。
 *
 * 仍然只说「形状」不说「折扣」：上游只公布结构（Free 有日额度、Pro 是 Free 的
 * 10 倍、超限排队而不是切预付），不公布绝对数字；我方把同一形状翻译成人民币，
 * 并把单位统一成 **usage credit**（1 credit = 2.5 分，见
 * `src/lib/billing/quota.ts`）。
 *
 * 三层各管一段，互不代付：
 *
 * | 层 | 计价 | 日额度 | 超限行为 |
 * | --- | --- | --- | --- |
 * | Free | ¥0 | 40 usage credit（= ¥1.00） | **硬阻断**，不排队、不转预付 |
 * | Pro | ¥100/月或 ¥1,000/年（席位） | 400 usage credit（= ¥10.00） | 排队，`credit-queue-removal` 打开后转硬阻断 |
 * | Team | ¥100/席位/月或 ¥1,000/席位/年 | 400 usage credit/席位 | 同 Pro，另受组织 `dailyLimitFen` 约束 |
 * | 预付 | 钱包余额（¥1 起充） | — | 只在用户**显式**选择时扣，日额度用尽绝不自动转扣 |
 *
 * 「1 充值 credit = ¥1.00」是钱包口径（`src/lib/money.ts` 的 `FEN_PER_CREDIT`），
 * 与这里的 usage credit 同名不同义，改代码时别混。
 */
export const SUBSCRIPTION_POLICY_ENABLED = true;

export const SUBSCRIPTION_POLICY = {
  currency: "CNY",
  usageUnit: "usage-credit",
  /** 1 usage credit = 2.5 分；用整数厘承载（100 厘 = 1 credit）。 */
  usageCentiCreditsPerCredit: 100,
  centiCreditsPerFen: 40,
  /**
   * **历史计量单位，别动。** `SubscriptionUsage.points` 列里已按 5 points = 1 分
   * 落库，改成 credit 会让历史行被静默重算。新口径只走 `dailyUsageCredits`。
   */
  subscriptionUsagePointsPerFen: 5,
  resetTimeZone: "Asia/Shanghai",
  resetAt: "00:00",
  monthlyEquivalentDays: 30,
  plans: {
    free: {
      monthlyPriceFen: 0,
      monthlyPricePerSeatFen: 0,
      annualPricePerSeatFen: 0,
      dailyUsageCredits: 40,
      dailyUsageBudgetFenEquivalent: 100,
      dailyUsagePoints: 500,
      pendingQueueCapacity: 2,
      concurrentSessionLimit: 1,
      seatsIncluded: 1,
    },
    pro: {
      monthlyPriceFen: 10_000,
      // Annual billing is ten monthly payments (two months free), matching the
      // reference workspace Team pricing shape without enabling checkout.
      annualPriceFen: 100_000,
      academicMonthlyPriceFen: 5_000,
      academicAnnualPriceFen: 50_000,
      monthlyPricePerSeatFen: 10_000,
      annualPricePerSeatFen: 100_000,
      dailyUsageCredits: 400,
      dailyUsageBudgetFenEquivalent: 1_000,
      dailyUsagePoints: 5_000,
      pendingQueueCapacity: 20,
      concurrentSessionLimit: 3,
      seatsIncluded: 1,
    },
    /**
     * Team 与 Pro 同额度，差别在**计价单位是席位**与集中管理能力；自助结算
     * 关闭（定价页 CTA 指向销售邮箱），所以这里没有 checkout 相关字段。
     */
    team: {
      monthlyPriceFen: 0,
      monthlyPricePerSeatFen: 10_000,
      annualPricePerSeatFen: 100_000,
      academicMonthlyPricePerSeatFen: 5_000,
      academicAnnualPricePerSeatFen: 50_000,
      dailyUsageCredits: 400,
      dailyUsageBudgetFenEquivalent: 1_000,
      dailyUsagePoints: 5_000,
      pendingQueueCapacity: 20,
      concurrentSessionLimit: 3,
      seatsIncluded: 1,
      selfServeCheckout: false,
    },
  },
  meteredUsage: ["llm", "compute"] as const,
  /**
   * 明确「不参与日额度计量」的资金来源：预付钱包与包价 SKU 都不是订阅额度，
   * 混进来的后果是同一笔消费被算两次额度。
   */
  excludedFunding: ["workspace-prepaid-wallet", "flat-price-sku"] as const,
} as const;

export const PRO_FREE_DAILY_USAGE_POINT_RATIO =
  SUBSCRIPTION_POLICY.plans.pro.dailyUsagePoints /
  SUBSCRIPTION_POLICY.plans.free.dailyUsagePoints;

export const SUBSCRIPTION_USAGE_POINTS_PER_FEN = SUBSCRIPTION_POLICY.subscriptionUsagePointsPerFen;

/** 兼容旧调用点的格式化函数；新代码请用 `src/lib/billing/price.ts`。 */
export function formatCnyFen(fen: number): string {
  const yuan = fen / 100;
  return `¥${Number.isInteger(yuan) ? yuan.toFixed(0) : yuan.toFixed(2)}`;
}

export function formatDailyUsagePoints(points: number): string {
  return `${points} 订阅用量积分`;
}

/**
 * 年付摊到每月（整分，**向上**取整）。
 *
 * 旧实现用 `Math.round`，会把 ¥1,000/年 摊成 8333 分（¥83.33），而定价面其余
 * 位置写的是 ¥83.34 —— 这 1 分差正是 A12 要消掉的漂移。格式化与换算的权威
 * 定义在 `src/lib/billing/price.ts`（`annualMonthlyEquivalentFen`），这里保留
 * 同名转发给旧调用点，逻辑只此一份的语义靠「两边都向上取整 + 测试比对」保证。
 */
export function annualMonthlyEquivalentFen(annualPriceFen: number): number {
  if (!Number.isSafeInteger(annualPriceFen) || annualPriceFen < 0) throw new RangeError("annual_price_invalid");
  if (annualPriceFen === 0) return 0;
  return Math.ceil(annualPriceFen / 12);
}

/** Fraction of the annual list price that annual billing saves (two months). */
export function annualSavingsRatio(monthlyPriceFen: number, annualPriceFen: number): number {
  return 1 - annualPriceFen / (monthlyPriceFen * 12);
}

/**
 * Meter integer fen-equivalent LLM and compute costs together. This never
 * reads or mutates the wallet.
 */
export function meterSubscriptionUsagePoints(input: {
  llmCostFenEquivalent: number;
  computeCostFenEquivalent: number;
}): number {
  const costs = [input.llmCostFenEquivalent, input.computeCostFenEquivalent];
  if (costs.some((cost) => typeof cost !== "number" || !Number.isSafeInteger(cost) || cost < 0)) {
    throw new RangeError("subscription_usage_cost_invalid");
  }
  const totalFenEquivalent = costs[0] + costs[1];
  if (!Number.isSafeInteger(totalFenEquivalent)) {
    throw new RangeError("subscription_usage_cost_invalid");
  }
  const usagePoints = totalFenEquivalent * SUBSCRIPTION_USAGE_POINTS_PER_FEN;
  if (!Number.isSafeInteger(usagePoints)) {
    throw new RangeError("subscription_usage_cost_invalid");
  }
  return usagePoints;
}
