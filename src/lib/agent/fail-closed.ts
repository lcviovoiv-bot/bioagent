/**
 * One refusal type for "the caller asked us never to fall back".
 *
 * `disable_fallbacks` is a promise that a turn either runs the way it was
 * asked to or fails. Two layers can otherwise downgrade silently:
 *
 * - the native tool loop retries a tools-capability rejection once without
 *   tools (`model-http.ts`), and
 * - the dialogue's provider rejection is softened into a canned reply by the
 *   engine's per-turn catch.
 *
 * Both must surface the same stable code so `Task.error` projects it as
 * `fallback_disabled` (`api-keys/public-view.ts`) instead of `task_failed`.
 */
export const FALLBACK_DISABLED = "fallback_disabled";

export class FallbackDisabledError extends Error {
  constructor() {
    super(FALLBACK_DISABLED);
    this.name = "FallbackDisabledError";
  }
}
