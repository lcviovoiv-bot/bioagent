/**
 * Proposed subscription limits for the first rollout.
 *
 * This module is configuration only. No billing, queue, or scheduler path reads
 * it yet; keep this false until those paths enforce the same policy atomically.
 * Usage budgets are CNY-fen-equivalent accounting units, not wallet credits,
 * cash, or fixed prices for individual SKUs.
 */
export const SUBSCRIPTION_POLICY_ENABLED = false;

export const SUBSCRIPTION_POLICY = {
  currency: "CNY",
  usageUnit: "CNY-fen-equivalent",
  resetTimeZone: "Asia/Shanghai",
  resetAt: "00:00",
  monthlyEquivalentDays: 30,
  plans: {
    free: {
      monthlyPriceFen: 0,
      dailyUsageBudgetFenEquivalent: 10,
      pendingQueueCapacity: 2,
      concurrentSessionLimit: 1,
    },
    pro: {
      monthlyPriceFen: 10_000,
      academicMonthlyPriceFen: 5_000,
      dailyUsageBudgetFenEquivalent: 100,
      pendingQueueCapacity: 20,
      concurrentSessionLimit: 3,
    },
  },
  meteredUsage: ["llm", "compute"] as const,
  excludedFunding: ["workspace-prepaid-wallet", "flat-price-sku"] as const,
} as const;

export const PRO_FREE_DAILY_BUDGET_RATIO =
  SUBSCRIPTION_POLICY.plans.pro.dailyUsageBudgetFenEquivalent /
  SUBSCRIPTION_POLICY.plans.free.dailyUsageBudgetFenEquivalent;

export function formatCnyFen(fen: number): string {
  const yuan = fen / 100;
  return `¥${Number.isInteger(yuan) ? yuan.toFixed(0) : yuan.toFixed(2)}`;
}

export function formatUsageBudget(fenEquivalent: number): string {
  return `${formatCnyFen(fenEquivalent)} 等值`;
}
