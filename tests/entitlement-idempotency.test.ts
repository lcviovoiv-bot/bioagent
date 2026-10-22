import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  assertCouponRedeemable,
  assertCouponNotRedeemed,
  decideAllowanceAdmission,
  assertWindowMatches,
  assertReservationTransitionable,
  type Coupon,
} from "../src/lib/ops/biomni/entitlement-idempotency";

const coupon = (over: Partial<Coupon> = {}): Coupon => ({
  id: "c1", scope: "organization", scopeKey: "org_a", state: "active", expiresAt: null, ...over,
});

test("assertCouponRedeemable: active + matching scope applies exactly once", () => {
  const r = assertCouponRedeemable(coupon(), "organization", "org_a", 1000);
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.discounted, true);
});

test("assertCouponRedeemable: scope mismatch refused", () => {
  const r = assertCouponRedeemable(coupon(), "user", "org_a", 1000);
  assert.ok(!r.ok);
  if (!r.ok) assert.equal(r.reason, "coupon_scope_mismatch");
});

test("assertCouponRedeemable: scope key mismatch refused", () => {
  const r = assertCouponRedeemable(coupon(), "organization", "org_b", 1000);
  assert.ok(!r.ok);
  if (!r.ok) assert.equal(r.reason, "coupon_scope_key_mismatch");
});

test("assertCouponRedeemable: used/expired/void refused", () => {
  for (const state of ["used", "expired", "void"] as const) {
    const r = assertCouponRedeemable(coupon({ state }), "organization", "org_a", 1000);
    assert.ok(!r.ok);
    if (!r.ok) assert.equal(r.reason, `coupon_${state}`);
  }
});

test("assertCouponRedeemable: expiry by timestamp refused", () => {
  const r = assertCouponRedeemable(coupon({ expiresAt: 1000 }), "organization", "org_a", 1001);
  assert.ok(!r.ok);
  if (!r.ok) assert.equal(r.reason, "coupon_expired");
});

/* 阻断回归：R200 时间戳 NaN/非法值不得 fail-open 接受过期券 */

test("assertCouponRedeemable: NaN nowMs fails closed (not accept expired)", () => {
  const r = assertCouponRedeemable(coupon({ expiresAt: 1000 }), "organization", "org_a", NaN);
  assert.ok(!r.ok);
  if (!r.ok) assert.equal(r.reason, "illegal_now_timestamp");
});

test("assertCouponRedeemable: NaN expiresAt fails closed", () => {
  const r = assertCouponRedeemable(coupon({ expiresAt: NaN }), "organization", "org_a", 1000);
  assert.ok(!r.ok);
  if (!r.ok) assert.equal(r.reason, "illegal_coupon_expiry");
});

test("assertCouponRedeemable: Infinity nowMs fails closed", () => {
  const r = assertCouponRedeemable(coupon({ expiresAt: 1000 }), "organization", "org_a", Infinity);
  assert.ok(!r.ok);
  if (!r.ok) assert.equal(r.reason, "illegal_now_timestamp");
});

test("assertCouponRedeemable: negative nowMs fails closed (范围校验)", () => {
  const r = assertCouponRedeemable(coupon({ expiresAt: 1000 }), "organization", "org_a", -1);
  assert.ok(!r.ok);
  if (!r.ok) assert.equal(r.reason, "illegal_now_timestamp");
});

test("assertCouponRedeemable: negative expiresAt fails closed (范围校验)", () => {
  const r = assertCouponRedeemable(coupon({ expiresAt: -1000 }), "organization", "org_a", 1000);
  assert.ok(!r.ok);
  if (!r.ok) assert.equal(r.reason, "illegal_coupon_expiry");
});

test("assertCouponRedeemable: finite future expiry still applies (positive)", () => {
  const r = assertCouponRedeemable(coupon({ expiresAt: 2000 }), "organization", "org_a", 1000);
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.discounted, true);
});

test("assertCouponRedeemable: illegal state/scope fail-closed (not undefined lookup)", () => {
  const badState = assertCouponRedeemable(coupon({ state: "hacked" as never }), "organization", "org_a", 1000);
  assert.ok(!badState.ok);
  if (!badState.ok) assert.match(badState.reason, /illegal_coupon_state/);

  const badScope = assertCouponRedeemable(coupon({ scope: "admin" as never }), "organization", "org_a", 1000);
  assert.ok(!badScope.ok);
  if (!badScope.ok) assert.match(badScope.reason, /illegal_coupon_scope/);
});

test("assertCouponNotRedeemed: double redeem refused, empty key refused", () => {
  assert.equal(assertCouponNotRedeemed(new Set(), "org_a:coupon_c1").ok, true);
  const again = assertCouponNotRedeemed(new Set(["org_a:coupon_c1"]), "org_a:coupon_c1");
  assert.ok(!again.ok);
  if (!again.ok) assert.equal(again.reason, "coupon_already_redeemed");
  const empty = assertCouponNotRedeemed(new Set(), "");
  assert.ok(!empty.ok);
});

test("decideAllowanceAdmission: balance unknown fails closed, not treated as unlimited", () => {
  const r = decideAllowanceAdmission({ limit: null, used: 0, requested: 10, balanceKnown: false });
  assert.ok(!r.allowed);
  if (!r.allowed) assert.equal(r.reason, "balance_unknown");
});

test("decideAllowanceAdmission: null limit means no cap only when balance known", () => {
  const r = decideAllowanceAdmission({ limit: null, used: 0, requested: 10, balanceKnown: true });
  assert.ok(r.allowed);
  if (r.allowed) assert.equal(r.remaining, null);
});

test("decideAllowanceAdmission: exceeded refused, exact fit allowed", () => {
  const over = decideAllowanceAdmission({ limit: 100, used: 95, requested: 10, balanceKnown: true });
  assert.ok(!over.allowed);
  if (!over.allowed) assert.equal(over.reason, "allowance_exceeded");
  const fit = decideAllowanceAdmission({ limit: 100, used: 90, requested: 10, balanceKnown: true });
  assert.ok(fit.allowed);
  if (fit.allowed) assert.equal(fit.remaining, 0);
});

test("decideAllowanceAdmission: NaN/negative/invalid amounts fail closed", () => {
  for (const input of [
    { limit: 100, used: NaN, requested: 10, balanceKnown: true },
    { limit: 100, used: -1, requested: 10, balanceKnown: true },
    { limit: 100, used: 0, requested: 0, balanceKnown: true },
    { limit: -5, used: 0, requested: 10, balanceKnown: true },
  ]) {
    const r = decideAllowanceAdmission(input);
    assert.ok(!r.ok, JSON.stringify(input));
  }
});

test("assertWindowMatches: key or timezone mismatch refused (cross-window/DST)", () => {
  assert.equal(assertWindowMatches({ reservationWindowKey: "2026-10-22", derivedWindowKey: "2026-10-22", reservationTimezone: "Asia/Shanghai", derivedTimezone: "Asia/Shanghai" }).ok, true);
  const keyDiff = assertWindowMatches({ reservationWindowKey: "2026-10-22", derivedWindowKey: "2026-10-23", reservationTimezone: "Asia/Shanghai", derivedTimezone: "Asia/Shanghai" });
  assert.ok(!keyDiff.ok);
  if (!keyDiff.ok) assert.equal(keyDiff.reason, "window_key_mismatch");
  const tzDiff = assertWindowMatches({ reservationWindowKey: "2026-10-22", derivedWindowKey: "2026-10-22", reservationTimezone: "Asia/Shanghai", derivedTimezone: "America/New_York" });
  assert.ok(!tzDiff.ok);
  if (!tzDiff.ok) assert.equal(tzDiff.reason, "window_timezone_mismatch");
});

test("assertReservationTransitionable: only reserved may transition; terminal is terminal", () => {
  assert.equal(assertReservationTransitionable("reserved", "close").ok, true);
  assert.equal(assertReservationTransitionable("reserved", "cancel").ok, true);
  for (const state of ["closed", "cancelled", "expired"] as const) {
    const r = assertReservationTransitionable(state, "retry");
    assert.ok(!r.ok);
    if (!r.ok) assert.equal(r.reason, `already_${state}`);
  }
});

test("assertReservationTransitionable: illegal state fails closed", () => {
  const r = assertReservationTransitionable("hacked" as never, "close");
  assert.ok(!r.ok);
  if (!r.ok) assert.match(r.reason, /illegal_reservation_state/);
});
