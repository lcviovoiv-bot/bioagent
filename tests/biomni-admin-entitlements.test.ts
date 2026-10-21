import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decideQuotaReservation, usageWindow } from "../src/lib/ops/biomni/entitlements";

describe("Biomni entitlement preflight policy", () => {
  it("computes daily and monthly calendar windows in the configured timezone", () => {
    const instant = new Date("2026-10-20T17:30:00.000Z"); // Shanghai is already Oct 21.
    const daily = usageWindow(instant, "Asia/Shanghai", "day");
    assert.equal(daily.start.toISOString(), "2026-10-20T16:00:00.000Z");
    assert.equal(daily.end.toISOString(), "2026-10-21T16:00:00.000Z");
    const monthly = usageWindow(instant, "Asia/Shanghai", "month");
    assert.equal(monthly.start.toISOString(), "2026-09-30T16:00:00.000Z");
    assert.equal(monthly.end.toISOString(), "2026-10-31T16:00:00.000Z");
  });

  it("honors daylight-saving calendar days rather than assuming 24 hours", () => {
    const window = usageWindow(new Date("2026-03-08T16:00:00.000Z"), "America/New_York", "day");
    assert.equal(window.start.toISOString(), "2026-03-08T05:00:00.000Z");
    assert.equal(window.end.toISOString(), "2026-03-09T04:00:00.000Z");
    assert.equal(window.end.getTime() - window.start.getTime(), 23 * 60 * 60 * 1000);
  });

  it("blocks over-quota and over-concurrency while separating uncapped entitlement from wallet balance", () => {
    const common = { used: 8, requested: 3, active: 1, limit: 10, concurrencyLimit: 2 };
    assert.deepEqual(decideQuotaReservation(common), { allowed: false, reason: "quota_exceeded", remaining: 2, concurrentRemaining: 1 });
    assert.equal(decideQuotaReservation({ ...common, requested: 1, active: 2 }).reason, "concurrency_exceeded");
    assert.deepEqual(decideQuotaReservation({ ...common, limit: null, requested: 3 }), { allowed: true, remaining: null, concurrentRemaining: 0 });
    assert.equal(decideQuotaReservation({ ...common, concurrencyLimit: null }).reason, "limit_unconfigured");
  });

  it("allows a reservation only within both configured limits", () => {
    assert.deepEqual(decideQuotaReservation({ used: 7, requested: 2, active: 1, limit: 10, concurrencyLimit: 3 }), {
      allowed: true, remaining: 1, concurrentRemaining: 1,
    });
    assert.equal(decideQuotaReservation({ used: 0, requested: -1, active: 0, limit: 10, concurrencyLimit: 3 }).reason, "invalid_request");
  });
});
