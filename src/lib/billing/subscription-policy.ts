/**
 * Subscription plan limits.
 *
 * Biomni publishes only the shape, not the absolute numbers: usage is metered
 * from underlying LLM + compute, Pro gets exactly 10x Free's daily allowance,
 * and requests over the allowance queue instead of silently switching to the
 * prepaid wallet. These values translate that shape to CNY at the same numeric
 * price as the reference ($100 -> ¥100). Every point is metered from actual
 * LLM + compute fen-equivalent; five points represent one fen-equivalent.
 */
export const SUBSCRIPTION_POLICY_ENABLED = true;

export const SUBSCRIPTION_POLICY = {
  currency: "CNY",
  usageUnit: "subscription-usage-point",
  subscriptionUsagePointsPerFen: 5,
  resetTimeZone: "Asia/Shanghai",
  resetAt: "00:00",
  monthlyEquivalentDays: 30,
  plans: {
    free: {
      monthlyPriceFen: 0,
      // Biomni snapshot: 75 credits per day, reset 00:00 Asia/Shanghai, and the
      // plan allows up to 5 concurrent sessions.
      dailyUsageBudgetFenEquivalent: 15,
      dailyUsagePoints: 75,
      pendingQueueCapacity: 2,
      concurrentSessionLimit: 5,
    },
    pro: {
      monthlyPriceFen: 10_000,
      // Annual billing is ten monthly payments (two months free), matching the
      // reference workspace Team pricing shape without enabling checkout.
      annualPriceFen: 100_000,
      academicMonthlyPriceFen: 5_000,
      academicAnnualPriceFen: 50_000,
      // Pro is exactly 10x the free daily allowance (Biomni pricing FAQ), and
      // doubles the concurrent session ceiling.
      dailyUsageBudgetFenEquivalent: 150,
      dailyUsagePoints: 750,
      pendingQueueCapacity: 20,
      concurrentSessionLimit: 10,
    },
  },
  meteredUsage: ["llm", "compute"] as const,
  excludedFunding: ["workspace-prepaid-wallet", "flat-price-sku"] as const,
} as const;

export const PRO_FREE_DAILY_USAGE_POINT_RATIO =
  SUBSCRIPTION_POLICY.plans.pro.dailyUsagePoints /
  SUBSCRIPTION_POLICY.plans.free.dailyUsagePoints;

export const SUBSCRIPTION_USAGE_POINTS_PER_FEN = SUBSCRIPTION_POLICY.subscriptionUsagePointsPerFen;

export function formatCnyFen(fen: number): string {
  const yuan = fen / 100;
  return `¥${Number.isInteger(yuan) ? yuan.toFixed(0) : yuan.toFixed(2)}`;
}

export function formatDailyUsagePoints(points: number): string {
  return `${points} 订阅用量积分`;
}

/** Annual price expressed as a per-month equivalent (reference shows $83.34/seat/mo). */
export function annualMonthlyEquivalentFen(annualPriceFen: number): number {
  return Math.round(annualPriceFen / 12);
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
