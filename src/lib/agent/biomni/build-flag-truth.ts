/**
 * Build-time switch registry — the 35 `NEXT_PUBLIC_*` keys of the Biomni
 * frontend build, with the honest provenance of every Biomni-side value.
 *
 * Key set and grouping: `docs/biomni-rebuild/biomni-deep-audit-20261108/data/flags-35.csv`
 * (extracted from the JS bundle on 2026-11-07). The bundle only shows
 * `i.env.NEXT_PUBLIC_X` reads — deployment-injected values are NOT in the
 * static files, so a key's value can almost never be measured directly.
 *
 * Value provenance, deliberately narrow:
 *   - `inferred` — the value is deduced from direct behavioural/UI evidence of
 *     the 2026-11-17 logged-in session (a captured page or modal proves the
 *     feature was active; a normally-serving site proves maintenance was off).
 *     Every `inferred` row carries that evidence.
 *   - `unknown` — key known, no value evidence. The value stays null. Never
 *     guessed.
 *
 * `decision` records the #496 §WP1 replication decision (D2 default
 * `replicate`; D4 keeps the RMB credit system so `ENABLE_ANNUAL_BILLING` is
 * `not-adopted`; third-party/infra vendor config is `not-adopted`).
 *
 * `gated` records our side honestly: `true` only when an env read actually
 * exists at `reader`. A file existing is not a switch — the FLAGS-35-MAP rows
 * say so themselves.
 */

export type BuildFlagGroup = "billing" | "capability" | "compliance" | "enterprise" | "observability" | "ops";
export type BuildFlagValueProvenance = "inferred" | "unknown";
export type BuildFlagDecision = "replicate" | "not-adopted";

export type BuildFlagEntry = {
  /** The exact `NEXT_PUBLIC_*` name. */
  key: string;
  group: BuildFlagGroup;
  /** Biomni-side value; null when no value evidence exists. */
  biomniValue: boolean | string | null;
  provenance: BuildFlagValueProvenance;
  /** Evidence for the value (repo-relative); empty string when `unknown`. */
  evidence: string;
  decision: BuildFlagDecision;
  /** Closest BioAgent implementation, or "none". */
  bioagentReader: string;
  /** True only when that file actually reads this switch from the environment. */
  gated: boolean;
  /** Our default when `gated`; null when the switch is not read. */
  ourDefault: boolean | string | null;
  note: string;
};

export const BUILD_FLAG_REGISTRY: readonly BuildFlagEntry[] = [
  // ── billing (1) ──────────────────────────────────────────────────────────
  {
    key: "NEXT_PUBLIC_ENABLE_ANNUAL_BILLING", group: "billing",
    biomniValue: true, provenance: "inferred",
    evidence: "_ui_capture/pages/ui__upgrade_pro_yearly.html",
    decision: "not-adopted", bioagentReader: "none", gated: false, ourDefault: null,
    note: "Yearly pricing button captured, so the switch is on upstream. D4 keeps the RMB credit system; we do not replicate dollar annual billing.",
  },

  // ── capability (16) ──────────────────────────────────────────────────────
  {
    key: "NEXT_PUBLIC_API_URL", group: "capability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "none", gated: false, ourDefault: null,
    note: "Deployment-injected base URL; the bundle only shows the env read. Self-referential for us (we serve our own API).",
  },
  {
    key: "NEXT_PUBLIC_DOCS_URL", group: "capability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/capabilities.ts", gated: true, ourDefault: "/docs",
    note: "The docs tree is captured but the URL form (site-relative vs subdomain) was never measured, so the value stays unknown; our default is our own choice.",
  },
  {
    key: "NEXT_PUBLIC_ENABLE_APPS", group: "capability",
    biomniValue: true, provenance: "inferred",
    evidence: "_ui_capture/pages/ui__app_target_atlas__iframe.html",
    decision: "replicate", bioagentReader: "src/lib/runtime/capabilities.ts", gated: true, ourDefault: true,
    note: "The embedded apps iframe was captured live, so the switch is on upstream.",
  },
  {
    key: "NEXT_PUBLIC_ENABLE_AUTO_MODE", group: "capability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/capabilities.ts", gated: true, ourDefault: true,
    note: "No value evidence upstream; our default keeps today's behaviour and is not a claim about Biomni.",
  },
  {
    key: "NEXT_PUBLIC_ENABLE_CLOUD_STORAGE", group: "capability",
    biomniValue: true, provenance: "inferred",
    evidence: "_ui_capture/pages/files.html",
    decision: "replicate", bioagentReader: "src/lib/runtime/capabilities.ts", gated: true, ourDefault: true,
    note: "The files/cloud page was captured and /v2/cloud-storage/connections answered 200 in the same session.",
  },
  {
    key: "NEXT_PUBLIC_ENABLE_CRON_JOBS", group: "capability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/capabilities.ts", gated: true, ourDefault: true,
    note: "No value evidence upstream; our default keeps today's behaviour.",
  },
  {
    key: "NEXT_PUBLIC_ENABLE_CUSTOM_MODEL_PROFILES", group: "capability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/agent/biomni/model-profile.ts", gated: false, ourDefault: null,
    note: "Profile resolution exists but the switch is not read — a path is not a switch.",
  },
  {
    key: "NEXT_PUBLIC_ENABLE_CUSTOMER_BUCKET_UPLOADS", group: "capability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "none", gated: false, ourDefault: null,
    note: "Customer-owned bucket uploads are an enterprise build feature (B6-4, O6 decision pending).",
  },
  {
    key: "NEXT_PUBLIC_ENABLE_CUSTOMER_BUCKETS_UI", group: "capability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "none", gated: false, ourDefault: null,
    note: "Customer bucket management UI is an enterprise build feature (B6-4).",
  },
  {
    key: "NEXT_PUBLIC_ENABLE_DRAW_MOLECULE", group: "capability",
    biomniValue: true, provenance: "inferred",
    evidence: "_ui_capture/pages/draw-molecule-editor-20261117.png",
    decision: "replicate", bioagentReader: "src/lib/runtime/capabilities.ts", gated: true, ourDefault: true,
    note: "The Ketcher-class 'Draw molecule' modal was captured open with the full canvas, so the switch is on upstream. This change aligns our default to true; our side still ships SMILES input only (canvas is B6-8) — that is a feature gap, not a config gap.",
  },
  {
    key: "NEXT_PUBLIC_ENABLE_GENERAL_SUBAGENTS", group: "capability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/agent/subagent.ts", gated: false, ourDefault: null,
    note: "Subagent runtime exists but the switch is not read. The runtime flag enable-general-subagents is a separate layer (see flag-truth.ts).",
  },
  {
    key: "NEXT_PUBLIC_ENABLE_MCP_CONNECTORS", group: "capability",
    biomniValue: true, provenance: "inferred",
    evidence: "_ui_capture/pages/settings__connectors.html",
    decision: "replicate", bioagentReader: "src/lib/settings/connectors.ts", gated: false, ourDefault: null,
    note: "The settings connectors page was captured, so the switch is on upstream. Our connector management exists but is not gated by this switch.",
  },
  {
    key: "NEXT_PUBLIC_SESSION_DETAIL_SOURCE", group: "capability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/capabilities.ts", gated: true, ourDefault: "a1",
    note: "Upstream accepts mongo|clickhouse (session detail backend); our enum is a1|trace (event stream). Same name, different domain — no value to copy.",
  },
  {
    key: "NEXT_PUBLIC_SHOW_MODEL_SELECTOR", group: "capability",
    biomniValue: true, provenance: "inferred",
    evidence: "_ui_capture/pages/ui__model_picker.html",
    decision: "replicate", bioagentReader: "src/components/workbench/biomni/overlays.tsx", gated: false, ourDefault: null,
    note: "The model picker was captured, so the switch is on upstream. Our three-tier menu renders unconditionally — not gated.",
  },
  {
    key: "NEXT_PUBLIC_SHOW_SUBAGENT_TRACE", group: "capability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/capabilities.ts", gated: true, ourDefault: false,
    note: "No value evidence upstream; nested subagent traces are B6-1 on our side.",
  },
  {
    key: "NEXT_PUBLIC_USE_HPC_PIPELINES", group: "capability",
    biomniValue: true, provenance: "inferred",
    evidence: "_ui_capture/pages/pipelines__tab_pipelines.html",
    decision: "replicate", bioagentReader: "src/lib/runtime/capabilities.ts", gated: true, ourDefault: true,
    note: "The pipelines tab was captured, so the switch is on upstream.",
  },

  // ── compliance (2) ───────────────────────────────────────────────────────
  {
    key: "NEXT_PUBLIC_ENABLE_AI_DISCLAIMER", group: "compliance",
    biomniValue: true, provenance: "inferred",
    evidence: "docs/biomni-rebuild/biomni-full-audit-20261107/pages/support/verifying-ai-generated-content.md",
    decision: "replicate", bioagentReader: "src/lib/agent/ai-disclosure.ts", gated: false, ourDefault: null,
    note: "The disclosure is productised upstream (docs page captured; Message.ai_disclosure in the response contracts), so the switch is on. Our disclosure copy resolves unconditionally — not gated.",
  },
  {
    key: "NEXT_PUBLIC_EU_AI_ACT_CONTROLS", group: "compliance",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/eu-ai-act.ts", gated: true, ourDefault: false,
    note: "Flag exists upstream (bundle) but no value evidence; our gate is off unless explicitly enabled.",
  },

  // ── enterprise (6) ───────────────────────────────────────────────────────
  {
    key: "NEXT_PUBLIC_ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS", group: "enterprise",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/capabilities.ts", gated: true, ourDefault: false,
    note: "Enterprise customers were served from separate subdomains/builds; no per-customer value evidence (B6-6 is source-insufficient).",
  },
  {
    key: "NEXT_PUBLIC_ENABLE_ORG_SWITCHER", group: "enterprise",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/app/api/organizations/active/route.ts", gated: false, ourDefault: null,
    note: "Organization switching exists at the API level; the switch is not read.",
  },
  {
    key: "NEXT_PUBLIC_ENTERPRISE_ONBOARDING_NOTICE", group: "enterprise",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/enterprise-notices.ts", gated: true, ourDefault: null,
    note: "Per-customer build constant; value unknown (and per-customer by nature). Default null = no notice.",
  },
  {
    key: "NEXT_PUBLIC_ENTERPRISE_SIGNAL_SOURCE", group: "enterprise",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/enterprise-notices.ts", gated: true, ourDefault: null,
    note: "Per-customer telemetry source label (documentdb|clickhouse upstream); value unknown.",
  },
  {
    key: "NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE", group: "enterprise",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/enterprise-notices.ts", gated: true, ourDefault: null,
    note: "Per-customer build constant; value unknown.",
  },
  {
    key: "NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE_MODE", group: "enterprise",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/enterprise-notices.ts", gated: true, ourDefault: "info",
    note: "Per-customer build constant; value unknown. Unset falls back to the reader's \"info\" tone.",
  },

  // ── observability (5) ────────────────────────────────────────────────────
  {
    key: "NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE", group: "observability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/analytics.ts", gated: true, ourDefault: false,
    note: "Internal-only token usage view behind the same switch (B6-9); no value evidence upstream.",
  },
  {
    key: "NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS", group: "observability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/analytics.ts", gated: true, ourDefault: false,
    note: "Event bus exists; no third-party SDK installed and no value evidence upstream (B6-10 vendor decision pending).",
  },
  {
    key: "NEXT_PUBLIC_METICULOUS_RECORDING_TOKEN", group: "observability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "not-adopted", bioagentReader: "none", gated: false, ourDefault: null,
    note: "Third-party session-replay vendor config; BioAgent does not adopt this vendor.",
  },
  {
    key: "NEXT_PUBLIC_PYLON_APP_ID", group: "observability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "not-adopted", bioagentReader: "none", gated: false, ourDefault: null,
    note: "Third-party support-chat vendor config; BioAgent does not adopt this vendor.",
  },
  {
    key: "NEXT_PUBLIC_SENTRY_DSN", group: "observability",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "not-adopted", bioagentReader: "none", gated: false, ourDefault: null,
    note: "Third-party error-monitoring vendor config; BioAgent does not adopt this vendor.",
  },

  // ── ops (5) ──────────────────────────────────────────────────────────────
  {
    key: "NEXT_PUBLIC_ENVIRONMENT", group: "ops",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "not-adopted", bioagentReader: "none", gated: false, ourDefault: null,
    note: "Deployment environment marker for Vercel/enterprise deployment detection; BioAgent deploys on Tencent Cloud.",
  },
  {
    key: "NEXT_PUBLIC_MAINTENANCE_END_TIME", group: "ops",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/maintenance.ts", gated: true, ourDefault: null,
    note: "Value unknown (and normally blank while maintenance is off). Default null = unset.",
  },
  {
    key: "NEXT_PUBLIC_MAINTENANCE_MESSAGE", group: "ops",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "replicate", bioagentReader: "src/lib/runtime/maintenance.ts", gated: true, ourDefault: null,
    note: "Value unknown (and normally blank while maintenance is off). Default null = unset.",
  },
  {
    key: "NEXT_PUBLIC_MAINTENANCE_MODE", group: "ops",
    biomniValue: false, provenance: "inferred",
    evidence: "tests/fixtures/biomni-v2-flags-20261117.json",
    decision: "replicate", bioagentReader: "src/lib/runtime/maintenance.ts", gated: true, ourDefault: false,
    note: "The frozen capture proves the site served normally on 2026-11-17T03:42Z (flags answered, no maintenance banner anywhere in the session), so maintenance mode was off.",
  },
  {
    key: "NEXT_PUBLIC_VERCEL_ENV", group: "ops",
    biomniValue: null, provenance: "unknown", evidence: "",
    decision: "not-adopted", bioagentReader: "none", gated: false, ourDefault: null,
    note: "Deployment-platform variable (derives the Sentry environment); BioAgent deploys on Tencent Cloud.",
  },
];
