/**
 * Fixed-window rate limit for the public API (WP7-b).
 *
 * Deliberately small and dependency-free: one Map per process, reset when the
 * window rolls over. That is enough for a single-node deployment and the caller
 * is expected to move to a shared store when the API runs on more than one.
 */

export type RateLimitDecision = { allowed: boolean; remaining: number; resetAt: number };

export type RateLimiter = (key: string) => RateLimitDecision;

export const DEFAULT_RATE_LIMIT = 120;
export const DEFAULT_RATE_WINDOW_MS = 60_000;

export function createRateLimiter(options?: {
  limit?: number;
  windowMs?: number;
  now?: () => number;
}): RateLimiter {
  const limit = Math.max(1, Math.trunc(options?.limit ?? DEFAULT_RATE_LIMIT));
  const windowMs = Math.max(1_000, Math.trunc(options?.windowMs ?? DEFAULT_RATE_WINDOW_MS));
  const now = options?.now ?? (() => Date.now());
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (key: string): RateLimitDecision => {
    const at = now();
    const bucket = buckets.get(key);
    if (!bucket || at >= bucket.resetAt) {
      const resetAt = at + windowMs;
      buckets.set(key, { count: 1, resetAt });
      return { allowed: true, remaining: limit - 1, resetAt };
    }
    if (bucket.count >= limit) return { allowed: false, remaining: 0, resetAt: bucket.resetAt };
    bucket.count += 1;
    return { allowed: true, remaining: limit - bucket.count, resetAt: bucket.resetAt };
  };
}
