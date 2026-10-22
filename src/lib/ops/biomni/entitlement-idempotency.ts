/**
 * Entitlement reservation idempotency & boundary contract (W12 / T32).
 *
 * `usage.ts` already carries a strong runtime reservation (`reserveOrganizationUsage`
 * with optimistic-lock versioning, per-window daily cap, concurrency cap, DST-aware
 * windows, and transaction retry). This module is the *pure judgment* layer that
 * decides the boundary cases that runtime path must not silently get wrong:
 *
 *   - coupon idempotency: a coupon applies exactly once, and only to a matching
 *     scope; a reused, expired, or scope-mismatched coupon must not discount.
 *   - balance null vs unconfigured: a missing balance is NOT the same as an
 *     unlimited allowance; it must fail-closed rather than pass as "no cap".
 *   - cross-window / DST: a reservation charged against the wrong civil window
 *     (or a stale window after a DST shift) must be refused.
 *   - cancel / expire / retry: terminal states are terminal; a retry after cancel
 *     or expiry must not resurrect the reservation.
 *
 * Every function is a pure reducer over explicit inputs; none touches the DB.
 * The invariant that matters: illegal / unknown values fail-closed, never pass
 * through a lookup that yields `undefined` and lets the check collapse to "ok".
 */

/** A coupon's redemption scope. */
export type CouponScope = "organization" | "user" | "plan";

export type CouponState = "active" | "used" | "expired" | "void";

export interface Coupon {
  id: string;
  scope: CouponScope;
  scopeKey: string;
  state: CouponState;
  expiresAt: number | null;
}

/** The known coupon states; anything else is an illegal value, not "inactive". */
const COUPON_STATES: readonly CouponState[] = ["active", "used", "expired", "void"];
const COUPON_SCOPES: readonly CouponScope[] = ["organization", "user", "plan"];

export type CouponCheck =
  | { ok: true; discounted: boolean }
  | { ok: false; reason: string };

/** Decide whether a coupon may apply to a single reservation, exactly once. */
export function assertCouponRedeemable(coupon: Coupon, targetScope: CouponScope, targetKey: string, nowMs: number): CouponCheck {
  if (!COUPON_STATES.includes(coupon.state)) {
    return { ok: false, reason: `illegal_coupon_state:${String(coupon.state)}` };
  }
  if (!COUPON_SCOPES.includes(coupon.scope) || !COUPON_SCOPES.includes(targetScope)) {
    return { ok: false, reason: "illegal_coupon_scope" };
  }
  if (coupon.scope !== targetScope) {
    return { ok: false, reason: "coupon_scope_mismatch" };
  }
  if (coupon.scopeKey !== targetKey) {
    return { ok: false, reason: "coupon_scope_key_mismatch" };
  }
  if (coupon.state !== "active") {
    return { ok: false, reason: `coupon_${coupon.state}` };
  }
  // 时间戳必须是「有限非负」实数（epoch 毫秒）：NaN / Infinity / 负数时间戳会让
  // `expiresAt <= nowMs` 比较失效或语义错乱，从而让已过期（或时间戳非法）的优惠券
  // fail-open 通过。这里先 fail-closed 校验时间字段的有限性与范围，再判断是否过期。
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    return { ok: false, reason: "illegal_now_timestamp" };
  }
  if (coupon.expiresAt !== null) {
    if (!Number.isFinite(coupon.expiresAt) || coupon.expiresAt < 0) {
      return { ok: false, reason: "illegal_coupon_expiry" };
    }
    if (coupon.expiresAt <= nowMs) {
      return { ok: false, reason: "coupon_expired" };
    }
  }
  return { ok: true, discounted: true };
}

/** Whether a coupon was already redeemed for a specific target — a second use
 * must never discount again. */
export function assertCouponNotRedeemed(redeemedKeys: ReadonlySet<string>, redemptionKey: string): CouponCheck {
  if (redemptionKey.length === 0) {
    return { ok: false, reason: "empty_redemption_key" };
  }
  if (redeemedKeys.has(redemptionKey)) {
    return { ok: false, reason: "coupon_already_redeemed" };
  }
  return { ok: true, discounted: true };
}

export type BalanceDecision =
  | { allowed: true; remaining: number | null }
  | { allowed: false; reason: string };

/** A null daily cap means "no daily allowance cap", NOT "unknown balance". A
 * caller that cannot prove the balance must pass `balanceKnown=false`, which
 * fails closed instead of silently treating the unknown as unlimited. */
export function decideAllowanceAdmission(input: {
  limit: number | null;
  used: number;
  requested: number;
  balanceKnown: boolean;
}): BalanceDecision {
  if (!input.balanceKnown) {
    return { allowed: false, reason: "balance_unknown" };
  }
  if (![input.used, input.requested].every(Number.isFinite) || input.used < 0 || input.requested <= 0) {
    return { allowed: false, reason: "invalid_amount" };
  }
  if (input.limit === null) {
    return { allowed: true, remaining: null };
  }
  if (!Number.isFinite(input.limit) || input.limit < 0) {
    return { allowed: false, reason: "invalid_limit" };
  }
  const remaining = Math.max(0, input.limit - input.used);
  if (input.requested > remaining) {
    return { allowed: false, reason: "allowance_exceeded" };
  }
  return { allowed: true, remaining: remaining - input.requested };
}

export type WindowCheck = { ok: true } | { ok: false; reason: string };

/** A reservation's civil window must match the window derived for its charge
 * time, and must not be stale across a DST boundary. Mismatch means the charge
 * would land in the wrong bucket — refuse rather than double-count. */
export function assertWindowMatches(input: {
  reservationWindowKey: string;
  derivedWindowKey: string;
  reservationTimezone: string;
  derivedTimezone: string;
}): WindowCheck {
  if (input.reservationWindowKey !== input.derivedWindowKey) {
    return { ok: false, reason: "window_key_mismatch" };
  }
  if (input.reservationTimezone !== input.derivedTimezone) {
    return { ok: false, reason: "window_timezone_mismatch" };
  }
  return { ok: true };
}

/** Terminal reservation states are terminal. */
export type ReservationState = "reserved" | "closed" | "cancelled" | "expired";

const RESERVATION_STATES: readonly ReservationState[] = ["reserved", "closed", "cancelled", "expired"];

export type StateTransitionCheck = { ok: true } | { ok: false; reason: string };

/** Only an `reserved` reservation may transition; a cancel/expire/retry against
 * a terminal state must be refused rather than resurrected. */
export function assertReservationTransitionable(current: ReservationState, action: "close" | "cancel" | "expire" | "retry"): StateTransitionCheck {
  if (!RESERVATION_STATES.includes(current)) {
    return { ok: false, reason: `illegal_reservation_state:${String(current)}` };
  }
  if (current !== "reserved") {
    return { ok: false, reason: `already_${current}` };
  }
  return { ok: true };
}
