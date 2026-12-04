/**
 * Biomni's deployed configuration, as values.
 *
 * `docs/biomni-parity/FLAGS-35-MAP.md` maps the 35 build-time `NEXT_PUBLIC_*`
 * switches onto BioAgent implementation files, but a switch name is not a
 * configuration: it says the code exists in the bundle, not whether this
 * deployment turned it on. The patrol's `config` face captures `/api/config`
 * from the live site, which is the same 21 feature switches *with* their values.
 * That payload is vendored to `config/biomni-live-config.json` so the values are
 * a reviewable file instead of a claim in a doc.
 *
 * This module is the single reader of that file:
 *
 * - `biomniFeature(key)` is the captured value (the default a deployment
 *   inherits when nothing overrides it);
 * - `readBiomniFeatures(env)` resolves the same 21 keys from the environment,
 *   plain name first and Biomni's `NEXT_PUBLIC_*` spelling second, exactly like
 *   `readCapabilities()` resolves its subset;
 * - `BIOMNI_CONFIG_DIVERGENCES` names the settings BioAgent deliberately does
 *   not copy, with the reason, so `scripts/check-config-parity.ts` can fail on
 *   *undocumented* drift instead of on the decisions we already made.
 *
 * Pure module: no network, no database, no mutation of the passed env.
 */

import live from "../../../config/biomni-live-config.json";

export type BiomniFeatureKey = keyof typeof live.features;

/** Every feature switch the live payload exposes, in payload order. */
export const BIOMNI_FEATURE_KEYS = Object.keys(live.features) as BiomniFeatureKey[];

/**
 * `null` is a real state in the payload: `showModelSelector` ships unset, which
 * means "the server did not pin it" and the client uses its own default. It is
 * not the same as `false`, so the resolver keeps three states.
 */
export type BiomniFeatureValue = boolean | null;

/**
 * Environment spelling per switch. The plain name is what BioAgent's own ops
 * runbook uses; the `NEXT_PUBLIC_*` name is what Biomni's build inlines. Where
 * Biomni's config key and its build flag disagree, the *build flag* wins here —
 * `enableDrawMoleculeWithoutUploads` is configured by
 * `NEXT_PUBLIC_ENABLE_DRAW_MOLECULE`, and that is the name an operator sets.
 */
const ENV_NAMES: Record<BiomniFeatureKey, readonly string[]> = {
  enableProductAnalytics: ["ENABLE_PRODUCT_ANALYTICS", "NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS"],
  enableApps: ["ENABLE_APPS", "NEXT_PUBLIC_ENABLE_APPS"],
  enableEnterpriseExternalIntegrations: [
    "ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS",
    "NEXT_PUBLIC_ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS",
  ],
  enableCloudStorage: ["ENABLE_CLOUD_STORAGE", "NEXT_PUBLIC_ENABLE_CLOUD_STORAGE"],
  enableMcpConnectors: ["ENABLE_MCP_CONNECTORS", "NEXT_PUBLIC_ENABLE_MCP_CONNECTORS"],
  enableCustomModelProfiles: ["ENABLE_CUSTOM_MODEL_PROFILES", "NEXT_PUBLIC_ENABLE_CUSTOM_MODEL_PROFILES"],
  enableCronJobs: ["ENABLE_CRON_JOBS", "NEXT_PUBLIC_ENABLE_CRON_JOBS"],
  enableCustomerBucketsUi: ["ENABLE_CUSTOMER_BUCKETS_UI", "NEXT_PUBLIC_ENABLE_CUSTOMER_BUCKETS_UI"],
  enableDrawMoleculeWithoutUploads: ["DRAW_MOLECULE", "NEXT_PUBLIC_ENABLE_DRAW_MOLECULE"],
  // No build flag in the bundle: Ketcher previews were never switch-gated upstream.
  enableKetcherPreviews: ["ENABLE_KETCHER_PREVIEWS"],
  enableCustomerBucketUploads: [
    "ENABLE_CUSTOMER_BUCKET_UPLOADS",
    "NEXT_PUBLIC_ENABLE_CUSTOMER_BUCKET_UPLOADS",
  ],
  enableDevRawTokenUsage: ["DEV_RAW_TOKEN_USAGE", "NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE"],
  enableOrgSwitcher: ["ENABLE_ORG_SWITCHER", "NEXT_PUBLIC_ENABLE_ORG_SWITCHER"],
  enableAutoMode: ["AUTO_MODE", "NEXT_PUBLIC_ENABLE_AUTO_MODE"],
  enableGeneralSubagents: ["ENABLE_GENERAL_SUBAGENTS", "NEXT_PUBLIC_ENABLE_GENERAL_SUBAGENTS"],
  enableAiDisclaimer: ["ENABLE_AI_DISCLAIMER", "NEXT_PUBLIC_ENABLE_AI_DISCLAIMER"],
  enableEuAiActControls: ["EU_AI_ACT_CONTROLS", "NEXT_PUBLIC_EU_AI_ACT_CONTROLS"],
  enableAnnualBilling: ["ENABLE_ANNUAL_BILLING", "NEXT_PUBLIC_ENABLE_ANNUAL_BILLING"],
  showModelSelector: ["SHOW_MODEL_SELECTOR", "NEXT_PUBLIC_SHOW_MODEL_SELECTOR"],
  showSubagentTrace: ["SHOW_SUBAGENT_TRACE", "NEXT_PUBLIC_SHOW_SUBAGENT_TRACE"],
  useHpcPipelines: ["USE_HPC_PIPELINES", "NEXT_PUBLIC_USE_HPC_PIPELINES"],
};

const TRUTHY = new Set(["1", "true", "yes", "on"]);
const FALSY = new Set(["0", "false", "no", "off"]);

/** The captured value for one switch — the default a deployment inherits. */
export function biomniFeature(key: BiomniFeatureKey): BiomniFeatureValue {
  return live.features[key];
}

/** Site-level scalars from the same payload (`docsUrl`, `sessionDetailSource`, …). */
export const BIOMNI_LIVE_SCALARS = live.scalars;

/** Provenance of the vendored payload, for reports and the parity gate. */
export const BIOMNI_LIVE_PROVENANCE = {
  capturedAt: live.capturedAt,
  upstream: live.upstream,
  provenance: live.provenance,
} as const;

/**
 * Resolves all 21 switches. An unrecognised spelling keeps the captured value
 * rather than flipping a feature off on a typo — same rule `readCapabilities()`
 * applies to its subset.
 */
export function readBiomniFeatures(env: NodeJS.ProcessEnv = process.env): Record<BiomniFeatureKey, BiomniFeatureValue> {
  const out = {} as Record<BiomniFeatureKey, BiomniFeatureValue>;
  for (const key of BIOMNI_FEATURE_KEYS) {
    const fallback = live.features[key];
    let resolved: BiomniFeatureValue = fallback;
    for (const name of ENV_NAMES[key]) {
      const raw = env[name];
      if (typeof raw !== "string" || !raw.trim()) continue;
      const value = raw.trim().toLowerCase();
      if (TRUTHY.has(value)) resolved = true;
      else if (FALSY.has(value)) resolved = false;
      break;
    }
    out[key] = resolved;
  }
  return out;
}

export type BiomniConfigDivergence = {
  /** The setting, as named in `config/biomni-live-config.json`. */
  setting: string;
  /** What Biomni's deployment has. */
  upstream: string;
  /** What BioAgent does instead. */
  ours: string;
  /** Why the difference is deliberate, or what has to be decided first. */
  reason: string;
  /**
   * `decision` = approved difference; `gap` = not implemented or not switchable
   * yet; `agrees` = switchless today but the effective value already matches, so
   * the entry only exists to keep the coverage check honest.
   */
  kind: "decision" | "gap" | "agrees";
};

/**
 * Settings that are knowingly *not* copied. The gate treats these as expected;
 * anything else that differs is a regression it will fail on.
 */
export const BIOMNI_CONFIG_DIVERGENCES: readonly BiomniConfigDivergence[] = [
  {
    setting: "sessionDetailSource",
    upstream: "clickhouse",
    ours: "trace (the event-stream source; \"clickhouse\" is accepted as an alias)",
    reason:
      "Upstream stores session detail in clickhouse and reads an event stream from it. In BioAgent the event stream is `traceEvents`, so the value maps onto `trace`; the literal `clickhouse` is accepted and resolves to the same thing instead of falling back. `a1` (kernel ledger) stays selectable and both sources fall back to each other when empty.",
    kind: "decision",
  },
  {
    setting: "docsUrl",
    upstream: "https://docs.biomni.phylo.bio",
    ours: "/docs",
    reason:
      "An absolute address to Biomni's docs would send BioAgent users to a third-party site. The default stays site-relative; a deployment can still set DOCS_URL.",
    kind: "decision",
  },
  {
    setting: "features.enableAnnualBilling",
    upstream: "true",
    ours: "n/a — RMB credit packs only",
    reason:
      "D4 (2026-11-10): BioAgent keeps the RMB credit system and does not replicate dollar annual subscriptions. Recorded as `n/a` in FLAGS-35-MAP row 1.",
    kind: "decision",
  },
  {
    setting: "features.enableProductAnalytics",
    upstream: "true",
    ours: "on by default (`PRODUCT_ANALYTICS`)",
    reason:
      "Value copied from upstream. The sink is BioAgent's own typed event bus writing to the server log — no third-party SDK — so \"on\" does not mean a vendor receives anything. `PRODUCT_ANALYTICS=0` turns it back off.",
    kind: "agrees",
  },
  {
    setting: "features.enableMcpConnectors",
    upstream: "true",
    ours: "always on",
    reason: "Implemented and switchless; the value agrees with upstream, only the switch is missing.",
    kind: "agrees",
  },
  {
    setting: "features.enableCustomModelProfiles",
    upstream: "true",
    ours: "always on",
    reason: "Implemented and switchless; the value agrees with upstream, only the switch is missing.",
    kind: "agrees",
  },
  {
    setting: "features.enableOrgSwitcher",
    upstream: "true",
    ours: "always on",
    reason: "Implemented and switchless; the value agrees with upstream, only the switch is missing.",
    kind: "agrees",
  },
  {
    setting: "features.enableDevRawTokenUsage",
    upstream: "false",
    ours: "off by default (`DEV_RAW_TOKEN_USAGE`)",
    reason: "analytics.ts and /api/ops/biomni/token-usage read the switch; the default matches upstream.",
    kind: "agrees",
  },
  {
    setting: "features.enableEuAiActControls",
    upstream: "false",
    ours: "off by default (`EU_AI_ACT_CONTROLS`)",
    reason: "eu-ai-act.ts reads the switch and fails closed; the default matches upstream.",
    kind: "agrees",
  },
  {
    setting: "features.enableCustomerBucketUploads",
    upstream: "false",
    ours: "not implemented",
    reason: "No customer-owned bucket path or isolated object-store credentials (B6-4, needs the O6 decision). The values agree by accident: there is nothing to turn on.",
    kind: "gap",
  },
  {
    setting: "features.enableCustomerBucketsUi",
    upstream: "false",
    ours: "not implemented",
    reason: "No customer bucket management UI (B6-4, O6 decision). Values agree because the surface does not exist.",
    kind: "gap",
  },
  {
    setting: "features.enableKetcherPreviews",
    upstream: "false",
    ours: "not implemented",
    reason:
      "molecule-input.ts validates SMILES but there is no Ketcher-class canvas, so the preview switch has nothing to gate (B6-8, O7 dependency decision).",
    kind: "gap",
  },
  {
    setting: "features.showModelSelector",
    upstream: "null (server does not pin it)",
    ours: "menu renders",
    reason: "Upstream ships the key unset; the client default is what renders. Not a difference in behaviour.",
    kind: "decision",
  },
  {
    setting: "scalars.apiUrl / pylonAppId / meticulousRecordingToken / sentry",
    upstream: "phylo.bio API, Pylon chat, Meticulous replay, Sentry",
    ours: "none adopted",
    reason: "Third-party vendors BioAgent does not use (FLAGS-35-MAP n/a-infra rows 28-30). The Pylon app id is kept in the vendored payload only as evidence.",
    kind: "decision",
  },
];
