import { SUBSCRIPTION_POLICY } from "@/lib/billing/subscription-policy";

/**
 * Client-safe Pro plan constants. Keep this module free of Prisma/server imports
 * so pricing UI can be bundled without pulling the database into the browser.
 */

export type ProCycle = "monthly" | "annual";

export const PRO_PRICE_FEN: Record<ProCycle, number> = {
  monthly: SUBSCRIPTION_POLICY.plans.pro.monthlyPriceFen,
  annual: SUBSCRIPTION_POLICY.plans.pro.annualPriceFen,
};

export const PRO_TERM_DAYS: Record<ProCycle, number> = { monthly: 30, annual: 365 };

export const PRO_CYCLE_LABEL: Record<ProCycle, string> = { monthly: "按月", annual: "按年" };

/** Job.priority value used by HPC pull agents; Free stays at the default 0. */
export const PRO_HPC_PRIORITY = 10;

export function isProCycle(value: unknown): value is ProCycle {
  return value === "monthly" || value === "annual";
}
