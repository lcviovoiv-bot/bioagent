export type UsageWindowUnit = "day" | "month";

export type UsageWindow = {
  start: Date;
  end: Date;
  resetsAt: Date;
  timezone: string;
};

function localParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return { year: Number(value.year), month: Number(value.month), day: Number(value.day) };
}

/** Convert a wall-clock calendar boundary to UTC while respecting DST. */
function localMidnightUtc(year: number, month: number, day: number, timezone: string): Date {
  const target = Date.UTC(year, month - 1, day);
  let guess = target;
  const format = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  for (let i = 0; i < 4; i += 1) {
    const map = Object.fromEntries(format.formatToParts(new Date(guess)).map((p) => [p.type, Number(p.value)]));
    const represented = Date.UTC(map.year, map.month - 1, map.day, map.hour, map.minute, map.second);
    const next = guess + target - represented;
    if (next === guess) break;
    guess = next;
  }
  return new Date(guess);
}

export function usageWindow(now: Date, timezone: string, unit: UsageWindowUnit): UsageWindow {
  // Validate the IANA zone up front; Intl throws RangeError for unknown zones.
  const { year, month, day } = localParts(now, timezone);
  const next = unit === "day"
    ? new Date(Date.UTC(year, month - 1, day + 1))
    : new Date(Date.UTC(year, month, 1));
  const start = localMidnightUtc(year, month, unit === "day" ? day : 1, timezone);
  const end = localMidnightUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), timezone);
  return { start, end, resetsAt: end, timezone };
}

export type QuotaDecision = { allowed: true; remaining: number | null; concurrentRemaining: number } | {
  allowed: false;
  reason: "quota_exceeded" | "concurrency_exceeded" | "limit_unconfigured" | "invalid_request";
  remaining: number | null;
  concurrentRemaining: number;
};

/** Pure preflight only. A production reservation must repeat this check atomically in the database. */
export function decideQuotaReservation(input: {
  limit: number | null;
  used: number;
  requested: number;
  concurrencyLimit: number | null;
  active: number;
}): QuotaDecision {
  // A missing daily cap means this entitlement has no daily allowance cap.
  // It does not imply an unlimited wallet balance; ledger funds remain separate.
  const remaining = input.limit === null ? null : Math.max(0, input.limit - input.used);
  const concurrentRemaining = input.concurrencyLimit === null ? 0 : Math.max(0, input.concurrencyLimit - input.active);
  if (![input.used, input.requested, input.active].every(Number.isFinite) || input.used < 0 || input.requested <= 0 || input.active < 0) {
    return { allowed: false, reason: "invalid_request", remaining, concurrentRemaining };
  }
  if (input.concurrencyLimit === null) {
    return { allowed: false, reason: "limit_unconfigured", remaining, concurrentRemaining };
  }
  if (remaining !== null && input.requested > remaining) {
    return { allowed: false, reason: "quota_exceeded", remaining, concurrentRemaining };
  }
  if (input.active >= input.concurrencyLimit) {
    return { allowed: false, reason: "concurrency_exceeded", remaining, concurrentRemaining };
  }
  return { allowed: true, remaining: remaining === null ? null : remaining - input.requested, concurrentRemaining: concurrentRemaining - 1 };
}
