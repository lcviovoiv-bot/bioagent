/** One limiter shared by every public API route, so the quota is per key, not per route. */
import { createRateLimiter } from "./rate-limit";

export const publicApiLimiter = createRateLimiter({ limit: 120, windowMs: 60_000 });
