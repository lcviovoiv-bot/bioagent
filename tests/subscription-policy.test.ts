import assert from "node:assert/strict";
import test from "node:test";
import {
  PRO_FREE_DAILY_USAGE_POINT_RATIO,
  SUBSCRIPTION_POLICY,
  SUBSCRIPTION_POLICY_ENABLED,
  SUBSCRIPTION_USAGE_POINTS_PER_FEN,
  meterSubscriptionUsagePoints,
} from "../src/lib/billing/subscription-policy";

test("plan defaults mirror the Biomni snapshot: 75 free / 750 pro points", () => {
  assert.equal(SUBSCRIPTION_POLICY.plans.free.dailyUsagePoints, 75);
  assert.equal(SUBSCRIPTION_POLICY.plans.pro.dailyUsagePoints, 750);
  assert.equal(PRO_FREE_DAILY_USAGE_POINT_RATIO, 10);
  assert.equal(SUBSCRIPTION_USAGE_POINTS_PER_FEN, 5);
  assert.equal(SUBSCRIPTION_POLICY_ENABLED, false);
  assert.equal(SUBSCRIPTION_POLICY.plans.free.dailyUsageBudgetFenEquivalent, 15);
  assert.equal(SUBSCRIPTION_POLICY.plans.pro.dailyUsageBudgetFenEquivalent, 150);
  assert.equal(SUBSCRIPTION_POLICY.plans.free.pendingQueueCapacity, 2);
  assert.equal(SUBSCRIPTION_POLICY.plans.pro.pendingQueueCapacity, 20);
  assert.equal(SUBSCRIPTION_POLICY.plans.free.concurrentSessionLimit, 5);
  assert.equal(SUBSCRIPTION_POLICY.plans.pro.concurrentSessionLimit, 10);
  assert.equal(SUBSCRIPTION_POLICY.plans.pro.monthlyPriceFen, 10_000);
  assert.equal(SUBSCRIPTION_POLICY.plans.pro.academicMonthlyPriceFen, 5_000);
  assert.equal(SUBSCRIPTION_POLICY.resetTimeZone, "Asia/Shanghai");
  assert.equal(SUBSCRIPTION_POLICY.resetAt, "00:00");
});

test("meters LLM and compute together in subscription points", () => {
  assert.equal(meterSubscriptionUsagePoints({ llmCostFenEquivalent: 5, computeCostFenEquivalent: 10 }), 75);
});

test("allows a zero-cost component when only one usage category is metered", () => {
  assert.equal(meterSubscriptionUsagePoints({ llmCostFenEquivalent: 0, computeCostFenEquivalent: 10 }), 50);
});

test("rejects negative, fractional, non-finite, and unsafe usage costs", () => {
  for (const value of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(
      () => meterSubscriptionUsagePoints({ llmCostFenEquivalent: value, computeCostFenEquivalent: 0 }),
      { name: "RangeError", message: "subscription_usage_cost_invalid" },
    );
  }
});

test("rejects totals that overflow when converted to usage points", () => {
  assert.throws(
    () => meterSubscriptionUsagePoints({ llmCostFenEquivalent: Number.MAX_SAFE_INTEGER, computeCostFenEquivalent: 0 }),
    { name: "RangeError", message: "subscription_usage_cost_invalid" },
  );
});
