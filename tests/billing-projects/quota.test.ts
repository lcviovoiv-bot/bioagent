/**
 * 三层商业化口径的契约：Free 40 credit/日硬阻断、Pro/Team 10x、预付独立。
 *
 * 断言的是**边界**而不是「跑通」：
 *  · 39.99 credit 放行、40.00 credit 拒绝（>= 而不是 >，上游 hard_blocked 在
 *    恰好用满时已经是 true）；
 *  · Free 到顶不排队（排队等于变相延长免费额度）；
 *  · Pro 到顶默认排队，`credit-queue-removal` 打开后转硬阻断；
 *  · 单位换算整数精确：40 credit = 100 分 = ¥1，改单位不改钱；
 *  · entitlement 视图的键名与上游逐字一致（含 `hard_block_limit`）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CENTI_CREDITS_PER_FEN,
  DAILY_USAGE_CREDITS,
  DEFAULT_QUOTA_FLAGS,
  DailyQuotaExceededError,
  assertDailyQuota,
  centiCreditsToFen,
  dailyQuota,
  entitlementView,
  evaluateDailyQuota,
  fenToCentiCredits,
  formatUsageCredits,
  quotaFlagsFrom,
} from "../../src/lib/billing/quota";
import { SUBSCRIPTION_POLICY } from "../../src/lib/billing/subscription-policy";

const FREE_LIMIT_FEN = 100; // 40 credit × 2.5 分
const PRO_LIMIT_FEN = 1_000;

test("free: 40 credit/day, hard-blocked at the boundary (>=, not >)", () => {
  assert.equal(DAILY_USAGE_CREDITS.free, 40);

  // 99 分 = 39.60 credit：放行
  const under = evaluateDailyQuota({ plan: "free", usedFen: 99 });
  assert.equal(under.state, "ok");
  assert.equal(under.allowed, true);
  assert.equal(under.hardBlocked, false);
  assert.equal(under.remainingCredits, 0.4);

  // 100 分 = 40.00 credit：到顶即阻断
  const atLimit = evaluateDailyQuota({ plan: "free", usedFen: FREE_LIMIT_FEN });
  assert.equal(atLimit.state, "hard_blocked");
  assert.equal(atLimit.allowed, false);
  assert.equal(atLimit.hardBlocked, true);
  assert.equal(atLimit.remainingCredits, 0);
  assert.equal(atLimit.percent, 100);

  // 超一点也一样阻断（不会因为「只超了 1 分」而放行）
  const over = evaluateDailyQuota({ plan: "free", usedFen: FREE_LIMIT_FEN + 1 });
  assert.equal(over.hardBlocked, true);
  assert.equal(over.remainingCentiCredits, 0);
});

test("free: never queues — piling requests into a queue would extend the free allowance", () => {
  const decision = evaluateDailyQuota({ plan: "free", usedFen: FREE_LIMIT_FEN, pendingCount: 0 });
  assert.equal(decision.queued, false);
  assert.equal(decision.prepaidAvailable, false, "prepaid is off by default: no silent wallet drain");

  // 即便有人把 credit-queue-removal 关掉、还留着排队位，Free 也不许排队。
  const withQueueFlagOff = evaluateDailyQuota({
    plan: "free",
    usedFen: FREE_LIMIT_FEN,
    flags: { prepaidCredits: true, creditQueueRemoval: false },
  });
  assert.equal(withQueueFlagOff.state, "hard_blocked");
  assert.equal(withQueueFlagOff.prepaidAvailable, true);
  assert.equal(withQueueFlagOff.funding, "subscription", "being blocked must not switch the funding source");
});

test("pro: 10x free, queue-then-hard-block depending on credit-queue-removal", () => {
  assert.equal(DAILY_USAGE_CREDITS.pro, DAILY_USAGE_CREDITS.free * 10);
  assert.equal(dailyQuota("pro").fenBudget, PRO_LIMIT_FEN);

  // 到顶但队列还有位：接受（排队），不算拒绝。
  const queued = evaluateDailyQuota({ plan: "pro", usedFen: PRO_LIMIT_FEN, pendingCount: 0 });
  assert.equal(queued.state, "queued");
  assert.equal(queued.allowed, true, "queuing is acceptance, not rejection");
  assert.equal(queued.deferred, true);
  assert.equal(queued.hardBlocked, false);

  // 队列满：硬阻断。
  const full = evaluateDailyQuota({ plan: "pro", usedFen: PRO_LIMIT_FEN, pendingCount: 20 });
  assert.equal(full.state, "hard_blocked", "queue is full → hard block, not an infinite queue");
  assert.equal(full.allowed, false);

  const removal = evaluateDailyQuota({
    plan: "pro",
    usedFen: PRO_LIMIT_FEN,
    flags: { prepaidCredits: false, creditQueueRemoval: true },
  });
  assert.equal(removal.state, "hard_blocked", "credit-queue-removal turns the queue off entirely");
  assert.equal(removal.deferred, false);
});

test("team: same 400 credit seat allowance as Pro", () => {
  const team = dailyQuota("team");
  assert.equal(team.limitCredits, 400);
  assert.equal(team.fenBudget, PRO_LIMIT_FEN);
  assert.equal(SUBSCRIPTION_POLICY.plans.team.monthlyPricePerSeatFen, 10_000);
  assert.equal(SUBSCRIPTION_POLICY.plans.team.selfServeCheckout, false);
});

test("unit conversion is integer-exact: 40 credit = 100 fen = ¥1.00", () => {
  assert.equal(CENTI_CREDITS_PER_FEN, 40);
  assert.equal(fenToCentiCredits(100), 4_000);
  assert.equal(centiCreditsToFen(4_000), 100);
  assert.equal(formatUsageCredits(4_000), "40.00");
  assert.equal(formatUsageCredits(3_760), "37.60");

  // 换单位不改钱：Free 的日预算仍是 ¥1，Pro 仍是 ¥10。
  assert.equal(centiCreditsToFen(dailyQuota("free").limitCentiCredits), 100);
  assert.equal(centiCreditsToFen(dailyQuota("pro").limitCentiCredits), 1_000);

  // 厘 → 分向上取整：余量不会因为取整变成「看起来还有额度」。
  assert.equal(centiCreditsToFen(1), 1);
  assert.equal(centiCreditsToFen(0), 0);
});

test("invalid input fails closed instead of silently rounding", () => {
  assert.throws(() => fenToCentiCredits(-1));
  assert.throws(() => fenToCentiCredits(1.5));
  assert.throws(() => evaluateDailyQuota({ plan: "free", usedFen: Number.NaN }));
  assert.throws(() => evaluateDailyQuota({ plan: "free", usedFen: 0, pendingCount: -1 }));
});

test("assertDailyQuota throws only on hard block (queued requests are accepted)", () => {
  assert.throws(
    () => assertDailyQuota({ plan: "free", usedFen: FREE_LIMIT_FEN }),
    (error: unknown) => {
      assert.ok(error instanceof DailyQuotaExceededError);
      assert.equal(error.code, "daily_usage_limit_reached");
      assert.equal(error.decision.plan, "free");
      assert.match(error.message, /40 credit/);
      return true;
    },
  );

  // Pro 到顶且有队列位：不抛，返回 deferred 决策。
  const deferred = assertDailyQuota({ plan: "pro", usedFen: PRO_LIMIT_FEN, pendingCount: 0 });
  assert.equal(deferred.state, "queued");

  assert.throws(
    () => assertDailyQuota({ plan: "pro", usedFen: PRO_LIMIT_FEN, pendingCount: 20 }),
    (error: unknown) => {
      assert.ok(error instanceof DailyQuotaExceededError);
      return true;
    },
  );
});

test("quotaFlagsFrom only trusts a literal boolean true (upstream value: boolean|string)", () => {
  const flags = quotaFlagsFrom((key) =>
    key === "prepaid-credits" ? "true" : key === "credit-queue-removal" ? true : undefined,
  );
  assert.deepEqual(flags, { prepaidCredits: false, creditQueueRemoval: true });
  assert.deepEqual(quotaFlagsFrom(() => undefined), DEFAULT_QUOTA_FLAGS);
});

test("entitlement view mirrors the upstream keys verbatim", () => {
  const view = entitlementView({
    plan: "free",
    usedFen: 40,
    now: new Date("2026-12-01T02:00:00Z"),
    resetsAt: "2026-12-01T16:00:00.000Z",
  });
  assert.deepEqual(Object.keys(view).sort(), [
    "daily_usage",
    "enforced",
    "exhausted",
    "free_tier_enabled",
    "pricing_tier",
    "pro_plan_enabled",
  ]);
  assert.deepEqual(Object.keys(view.daily_usage).sort(), [
    "daily_credit_usage",
    "daily_limit",
    "hard_block_limit",
    "hard_blocked",
    "limits",
    "remaining",
    "shared",
    "timezone",
    "usage_percent",
  ]);
  assert.equal(view.pricing_tier, "free");
  assert.equal(view.daily_usage.daily_limit, 40);
  assert.equal(view.daily_usage.hard_block_limit, 40);
  assert.equal(view.daily_usage.hard_blocked, false);
  assert.equal(view.daily_usage.daily_credit_usage, 16);
  assert.equal(view.daily_usage.remaining, 24);
  assert.equal(view.daily_usage.timezone, "Asia/Shanghai");
  assert.equal(view.daily_usage.shared, null);
  assert.equal(view.daily_usage.limits[0].period, "daily");
  assert.equal(view.daily_usage.limits[0].resets_at, "2026-12-01T16:00:00.000Z");
});
