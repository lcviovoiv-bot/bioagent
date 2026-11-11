import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PRO_PRICE_FEN,
  PRO_TERM_DAYS,
  activateProSubscription,
  addProTerm,
  getProPlanStatus,
  proDayKey,
  proResetAt,
  recordSubscriptionUsage,
} from "../src/lib/billing/pro-subscription";
import { isProCycle } from "../src/lib/billing/pro-plans";

function fakeDb(input: {
  subscription?: Record<string, unknown> | null;
  aggregate?: { points: number; fenEquivalent: number };
} = {}) {
  const writes: Array<Record<string, unknown>> = [];
  return {
    writes,
    proSubscription: {
      findFirst: async () => input.subscription ?? null,
    },
    subscriptionUsage: {
      aggregate: async () => ({
        _sum: {
          points: input.aggregate?.points ?? 0,
          fenEquivalent: input.aggregate?.fenEquivalent ?? 0,
        },
      }),
      upsert: async (args: Record<string, unknown>) => {
        writes.push(args);
        return args;
      },
    },
  };
}

describe("Pro plan pricing and day window", () => {
  it("keeps the reference numbers in CNY (¥100 / ¥83.34 / ¥1,000)", () => {
    assert.equal(PRO_PRICE_FEN.monthly, 10_000);
    assert.equal(PRO_PRICE_FEN.annual, 100_000);
    assert.equal(PRO_TERM_DAYS.monthly, 30);
    assert.equal(PRO_TERM_DAYS.annual, 365);
    assert.equal(isProCycle("monthly"), true);
    assert.equal(isProCycle("yearly"), false);
  });

  it("uses the Asia/Shanghai civil day and resets at local midnight", () => {
    const instant = new Date("2026-11-10T15:30:00.000Z"); // 23:30 Shanghai
    assert.equal(proDayKey(instant), "2026-11-10");
    assert.equal(proResetAt(instant), "2026-11-10T16:00:00.000Z");
    assert.equal(addProTerm(instant, 30).toISOString(), "2026-12-10T15:30:00.000Z");
  });
});

describe("Pro entitlement status", () => {
  it("reports Free with the Free daily allowance when no term is active", async () => {
    const status = await getProPlanStatus("user-1", new Date("2026-11-10T02:00:00Z"), fakeDb() as never);
    assert.equal(status.plan, "free");
    assert.equal(status.active, false);
    assert.equal(status.limits.dailyUsagePoints, 500);
    assert.equal(status.usage.limitPoints, 500);
    assert.equal(status.usage.percent, 0);
  });

  it("reports Pro and the 10x allowance while a paid term is active", async () => {
    const status = await getProPlanStatus("user-1", new Date("2026-11-10T02:00:00Z"), fakeDb({
      subscription: { id: "sub_1", endsAt: new Date("2026-12-10T00:00:00Z") },
      aggregate: { points: 2_500, fenEquivalent: 500 },
    }) as never);
    assert.equal(status.plan, "pro");
    assert.equal(status.active, true);
    assert.equal(status.limits.dailyUsagePoints, 5_000);
    assert.equal(status.usage.points, 2_500);
    assert.equal(status.usage.percent, 50);
  });
});

describe("Pro usage meter", () => {
  it("converts metered LLM + compute fen-equivalent into five points per fen", async () => {
    const db = fakeDb();
    await recordSubscriptionUsage({ userId: "u", kind: "run", refId: "job-1", fenEquivalent: 37 }, db as never);
    assert.equal(db.writes.length, 1);
    const write = db.writes[0] as { create: { points: number; fenEquivalent: number; kind: string; refId: string } };
    assert.equal(write.create.points, 185);
    assert.equal(write.create.fenEquivalent, 37);
    assert.equal(write.create.kind, "run");
    assert.equal(write.create.refId, "job-1");
  });

  it("ignores zero-cost turns and rejects invalid amounts", async () => {
    const db = fakeDb();
    await recordSubscriptionUsage({ userId: "u", kind: "chat", refId: "m1", fenEquivalent: 0 }, db as never);
    assert.equal(db.writes.length, 0);
    await assert.rejects(
      () => recordSubscriptionUsage({ userId: "u", kind: "chat", refId: "m2", fenEquivalent: -1 }, db as never),
      /invalid_usage_amount/,
    );
  });
});

describe("Pro term activation", () => {
  it("extends an active term from its current end instead of stacking", async () => {
    const created: Array<Record<string, unknown>> = [];
    const tx = {
      proSubscription: {
        findUnique: async () => null,
        findFirst: async () => ({ id: "sub-old", endsAt: new Date("2026-12-01T00:00:00Z") }),
        create: async (args: { data: Record<string, unknown> }) => {
          created.push(args.data);
          return args.data;
        },
      },
      proCheckout: { updateMany: async () => ({ count: 1 }) },
    };
    const sub = await activateProSubscription(tx as never, {
      userId: "u",
      checkoutId: "pco-1",
      paymentOrderId: "pay-1",
      cycle: "monthly",
      amountFen: 10_000,
      now: new Date("2026-11-10T00:00:00Z"),
    });
    assert.equal(created.length, 1);
    assert.equal((sub as { startsAt: Date }).startsAt.toISOString(), "2026-12-01T00:00:00.000Z");
    assert.equal((sub as { endsAt: Date }).endsAt.toISOString(), "2026-12-31T00:00:00.000Z");
  });

  it("is idempotent per checkout", async () => {
    const existing = { id: "sub-existing" };
    let creates = 0;
    const tx = {
      proSubscription: {
        findUnique: async () => existing,
        findFirst: async () => null,
        create: async () => { creates += 1; },
      },
      proCheckout: { updateMany: async () => ({ count: 1 }) },
    };
    const sub = await activateProSubscription(tx as never, {
      userId: "u",
      checkoutId: "pco-1",
      paymentOrderId: "pay-1",
      cycle: "annual",
      amountFen: 100_000,
    });
    assert.equal(sub, existing);
    assert.equal(creates, 0);
  });
});
