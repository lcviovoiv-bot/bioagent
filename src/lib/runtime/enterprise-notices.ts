/**
 * Enterprise deployment notices (WP7 / B6-5).
 *
 * Upstream Biomni injects `NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE`,
 * `_UPLOAD_NOTICE_MODE`, `ENTERPRISE_ONBOARDING_NOTICE` and
 * `ENTERPRISE_SIGNAL_SOURCE` at build time for per-customer builds; the audit
 * (`biomni-deep-audit-20261108/02_FLAGS_BUILD_VS_SERVER.md`) only proves the
 * names exist, not their behaviour or values. BioAgent therefore reads them at
 * request time and renders banners, the same way maintenance.ts does — the
 * plan (§4 B6-5) asks exactly for that reuse.
 *
 * Because there is no captured reference, the contract below is product-defined
 * and deliberately fails soft:
 *
 * - a blank value means "not configured" (no banner), never an empty bar;
 * - the plain name wins, the `NEXT_PUBLIC_*` spelling is a fallback;
 * - `_MODE` is presentation-only: `info` (default) or `warning`; an unknown
 *   mode falls back to `info` instead of dropping the operator's notice;
 * - every value is trimmed, collapsed to one line and length-capped, so a
 *   malformed environment can never inject markup-like noise or break layout.
 */

export type EnterpriseUploadNoticeMode = "info" | "warning";

export type EnterpriseNotices = {
  /** True when at least one notice or the signal source is configured. */
  enabled: boolean;
  /** `ENTERPRISE_UPLOAD_NOTICE` message, or null. */
  uploadNotice: string | null;
  /** Presentation tone for the upload notice; `info` when unset/invalid. */
  uploadNoticeMode: EnterpriseUploadNoticeMode;
  /** `ENTERPRISE_ONBOARDING_NOTICE` message, or null. */
  onboardingNotice: string | null;
  /** `ENTERPRISE_SIGNAL_SOURCE` label (e.g. the tenant's telemetry source), or null. */
  signalSource: string | null;
};

/** Upper bound for one notice; longer operator text is truncated, not rejected. */
export const MAX_ENTERPRISE_NOTICE_CHARS = 500;
/** Upper bound for the signal-source label. */
export const MAX_ENTERPRISE_SIGNAL_CHARS = 120;

const CONTROL = /[\u0000-\u001f\u007f]/g;

function firstValue(env: NodeJS.ProcessEnv, names: readonly string[]): string {
  for (const name of names) {
    const value = env[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/** One line, no control characters, capped; "" when nothing usable remains. */
function clean(value: string, maxChars: number): string | null {
  const collapsed = value.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  if (!collapsed) return null;
  return collapsed.length > maxChars ? collapsed.slice(0, maxChars).trimEnd() : collapsed;
}

function uploadMode(env: NodeJS.ProcessEnv): EnterpriseUploadNoticeMode {
  const raw = firstValue(env, [
    "ENTERPRISE_UPLOAD_NOTICE_MODE",
    "NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE_MODE",
  ]).toLowerCase();
  return raw === "warning" ? "warning" : "info";
}

export function readEnterpriseNotices(env: NodeJS.ProcessEnv = process.env): EnterpriseNotices {
  const uploadNotice = clean(
    firstValue(env, ["ENTERPRISE_UPLOAD_NOTICE", "NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE"]),
    MAX_ENTERPRISE_NOTICE_CHARS,
  );
  const onboardingNotice = clean(
    firstValue(env, ["ENTERPRISE_ONBOARDING_NOTICE", "NEXT_PUBLIC_ENTERPRISE_ONBOARDING_NOTICE"]),
    MAX_ENTERPRISE_NOTICE_CHARS,
  );
  const signalSource = clean(
    firstValue(env, ["ENTERPRISE_SIGNAL_SOURCE", "NEXT_PUBLIC_ENTERPRISE_SIGNAL_SOURCE"]),
    MAX_ENTERPRISE_SIGNAL_CHARS,
  );
  return {
    enabled: Boolean(uploadNotice || onboardingNotice || signalSource),
    uploadNotice,
    uploadNoticeMode: uploadMode(env),
    onboardingNotice,
    signalSource,
  };
}
