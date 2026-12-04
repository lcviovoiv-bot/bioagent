/**
 * Internal analytics event bus (WP7-l).
 *
 * Biomni ships product analytics through build flags (`PRODUCT_ANALYTICS`,
 * `DEV_RAW_TOKEN_USAGE`) wired to third-party SDKs. BioAgent starts with the
 * part that does not need a vendor or a database: a typed, sanitized event
 * record written to the server log. Swapping the sink later only means changing
 * `recordAnalyticsEvent`, not every call site.
 *
 * Rules that the tests pin down:
 * - the default follows Biomni's deployed value (`enableProductAnalytics: true`
 *   in `config/biomni-live-config.json`); an explicit falsy flag still wins, and
 *   the sink is the server log, never a third-party SDK;
 * - sensitive keys (tokens, secrets, keys, passwords, cookies, authorization)
 *   are dropped before anything is written;
 * - only scalar props are recorded, values are length-capped, and the event is
 *   dropped entirely when the name is not a simple identifier.
 */

import { biomniFeature } from "@/lib/runtime/biomni-config";

export type AnalyticsValue = string | number | boolean;

export type AnalyticsEvent = {
  name: string;
  props?: Record<string, AnalyticsValue>;
};

export type AnalyticsConfig = {
  /** Master switch for the internal bus. */
  enabled: boolean;
  /** Whether the internal-only raw token usage view may render. */
  rawTokenUsage: boolean;
};

const TRUTHY = new Set(["1", "true", "yes", "on"]);
const FALSY = new Set(["0", "false", "no", "off"]);

/** Keys whose value must never reach the log. */
const SENSITIVE_KEY = /token|secret|passw|authoriz|cookie|(?:api|private)[-_]?key|credential/i;

const MAX_PROPS = 20;
const MAX_KEY_LENGTH = 48;
const MAX_STRING_LENGTH = 200;
const NAME = /^[a-z][a-z0-9_.-]{0,63}$/i;

function firstValue(env: NodeJS.ProcessEnv, names: readonly string[]): string {
  for (const name of names) {
    const value = env[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function readAnalyticsConfig(env: NodeJS.ProcessEnv = process.env): AnalyticsConfig {
  const analyticsRaw = firstValue(env, ["PRODUCT_ANALYTICS", "NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS"]).toLowerCase();
  const rawTokensRaw = firstValue(env, ["DEV_RAW_TOKEN_USAGE", "NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE"]).toLowerCase();
  return {
    // Unset means "whatever the captured Biomni config says"; a recognised
    // spelling overrides it and an unrecognised one keeps that default.
    enabled: TRUTHY.has(analyticsRaw)
      ? true
      : FALSY.has(analyticsRaw)
        ? false
        : biomniFeature("enableProductAnalytics") === true,
    rawTokenUsage: TRUTHY.has(rawTokensRaw),
  };
}

/** Keep only safe scalar props; sensitive keys are dropped, not masked. */
export function sanitizeAnalyticsProps(
  props: Record<string, unknown> | undefined,
): Record<string, AnalyticsValue> {
  if (!props) return {};
  const out: Record<string, AnalyticsValue> = {};
  for (const [rawKey, rawValue] of Object.entries(props)) {
    if (Object.keys(out).length >= MAX_PROPS) break;
    const key = rawKey.trim();
    if (!key || key.length > MAX_KEY_LENGTH) continue;
    if (SENSITIVE_KEY.test(key)) continue;
    if (typeof rawValue === "boolean" || typeof rawValue === "number") {
      if (typeof rawValue === "number" && !Number.isFinite(rawValue)) continue;
      out[key] = rawValue;
      continue;
    }
    if (typeof rawValue === "string") {
      const value = rawValue.trim();
      if (!value) continue;
      out[key] = value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
    }
  }
  return out;
}

/**
 * Record one event. Returns true when it was written.
 *
 * The sink is deliberately boring (one JSON line on stdout) so a log shipper can
 * pick it up; it never throws, because telemetry must not break a request.
 */
export function recordAnalyticsEvent(
  event: AnalyticsEvent,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!readAnalyticsConfig(env).enabled) return false;
  if (!NAME.test(event.name)) return false;
  try {
    const line = JSON.stringify({
      kind: "analytics",
      name: event.name,
      at: new Date().toISOString(),
      props: sanitizeAnalyticsProps(event.props),
    });
    console.info(line);
    return true;
  } catch {
    return false;
  }
}
