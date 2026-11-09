/**
 * EU AI Act transparency controls (WP7-h / B6-7).
 *
 * Biomni exposes `NEXT_PUBLIC_EU_AI_ACT_CONTROLS` next to
 * `NEXT_PUBLIC_ENABLE_AI_DISCLAIMER`; the first step (per-message
 * `Message.aiDisclosure` badge) already shipped. The audit only proves the flag
 * name exists — no captured values, copy or pixel reference — so the remaining
 * controls implemented here are product-defined:
 *
 * 1. a region notice for visitors whose browser locale points at the EU/EEA,
 *    shown by the client banner;
 * 2. an `AI-DECLARATION.txt` attached to export packages, plus response
 *    headers on the export endpoint;
 * and the flag is read at request time (`/api/health`) instead of being baked
 * into the client bundle, like the other runtime switches.
 *
 * Parsing never throws and fails closed: only an explicit truthy boolean turns
 * the controls on, and an unknown region mode falls back to `off` so a typo can
 * never start showing a compliance notice in a non-EU deployment.
 */

export type EuAiActRegionNotice = "auto" | "always" | "off";

export type EuAiActControls = {
  /** True only for an explicit truthy flag. */
  enabled: boolean;
  /** `auto` = show only when the browser locale is EU/EEA; `always`; `off`. */
  regionNotice: EuAiActRegionNotice;
  /** Exports carry `AI-DECLARATION.txt` + declaration headers when enabled. */
  exportDeclaration: boolean;
};

const TRUTHY = new Set(["1", "true", "yes", "on"]);
const REGION_MODES: readonly EuAiActRegionNotice[] = ["auto", "always", "off"];

function firstValue(env: NodeJS.ProcessEnv, names: readonly string[]): string {
  for (const name of names) {
    const value = env[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function readEuAiActControls(env: NodeJS.ProcessEnv = process.env): EuAiActControls {
  const rawFlag = firstValue(env, ["EU_AI_ACT_CONTROLS", "NEXT_PUBLIC_EU_AI_ACT_CONTROLS"]).toLowerCase();
  const enabled = TRUTHY.has(rawFlag);
  const rawMode = firstValue(env, [
    "EU_AI_ACT_REGION_NOTICE",
    "NEXT_PUBLIC_EU_AI_ACT_REGION_NOTICE",
  ]).toLowerCase();
  // Unset means "auto" (the sensible default for an enabled control); a typo is
  // not treated as auto, it fails closed to "off".
  const regionNotice: EuAiActRegionNotice = !rawMode
    ? "auto"
    : (REGION_MODES as readonly string[]).includes(rawMode)
      ? (rawMode as EuAiActRegionNotice)
      : "off";
  return { enabled, regionNotice, exportDeclaration: enabled };
}
