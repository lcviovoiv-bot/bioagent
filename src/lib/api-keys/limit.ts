/**
 * Public API v1 rate limits (WP7-b).
 *
 * The captured API docs (`pages/api/rate-limits.md`, transcribed in
 * `docs/biomni-rebuild/biomni-deep-audit-20261108/07_DOCS_FACTS.md`) publish one
 * quota per endpoint class, per minute:
 *
 * - write:   60/min  — create task, send message, run review, project create/update
 * - cancel: 120/min  — cancel a task/message, delete a task/project
 * - upload: 300/min  — request upload, part URLs, finalize (the three upload steps)
 * - download: 300/min — file content and result download URLs
 * - read:   600/min  — every other GET
 *
 * Buckets are per API key **and** per class, so exhausting the write quota does
 * not eat into the read quota. The window is a fixed one minute; the store is
 * in-process and single-node, which is the deployment shape today (documented in
 * `rate-limit.ts`).
 */
import { createRateLimiter, type RateLimitDecision, type RateLimiter } from "./rate-limit";

export type { RateLimitDecision };

export const PUBLIC_RATE_CLASSES = ["read", "write", "cancel", "upload", "download"] as const;

export type PublicRateClass = (typeof PUBLIC_RATE_CLASSES)[number];

/** Requests per minute per API key, from the captured docs. */
export const PUBLIC_RATE_LIMITS: Readonly<Record<PublicRateClass, number>> = {
  read: 600,
  write: 60,
  cancel: 120,
  upload: 300,
  download: 300,
};

export const PUBLIC_RATE_WINDOW_MS = 60_000;

export type PublicApiLimiter = (keyId: string, rateClass?: PublicRateClass) => RateLimitDecision;

export type PublicApiLimiterOptions = {
  now?: () => number;
  windowMs?: number;
};

/** Build an isolated set of class limiters (tests use a fake clock). */
export function createPublicApiLimiter(options: PublicApiLimiterOptions = {}): PublicApiLimiter {
  const windowMs = options.windowMs ?? PUBLIC_RATE_WINDOW_MS;
  const limiters = new Map<PublicRateClass, RateLimiter>();
  for (const rateClass of PUBLIC_RATE_CLASSES) {
    limiters.set(
      rateClass,
      createRateLimiter({ limit: PUBLIC_RATE_LIMITS[rateClass], windowMs, now: options.now }),
    );
  }
  return (keyId: string, rateClass: PublicRateClass = "read"): RateLimitDecision => {
    const bucketKey = `${rateClass}:${keyId}`;
    const limiter = limiters.get(rateClass);
    /* c8 ignore next -- rate classes are a closed set; the guard is defense in depth */
    if (!limiter) return { allowed: false, remaining: 0, resetAt: Date.now() + windowMs };
    return limiter(bucketKey);
  };
}

/** Process-wide limiter shared by every /api/v1 route. */
export const publicApiLimiter = createPublicApiLimiter();

/** `retry-after` value (whole seconds, at least 1) the 429 response advertises. */
export function retryAfterSeconds(decision: RateLimitDecision, now = Date.now()): number {
  return Math.max(1, Math.ceil((decision.resetAt - now) / 1000));
}
