/**
 * Runtime capability switches.
 *
 * #496 WP7-k lists five Biomni build flags (`ENABLE_APPS`,
 * `ENABLE_CLOUD_STORAGE`, `USE_HPC_PIPELINES`, `SESSION_DETAIL_SOURCE`,
 * `DOCS_URL`) whose features BioAgent already implements but cannot configure.
 * This registry reads them at request time, keeps the current behaviour as the
 * default, and validates values instead of trusting them:
 *
 * - an unknown boolean spelling leaves the capability at its default;
 * - `SESSION_DETAIL_SOURCE` only accepts a known enum, anything else falls back;
 * - `DOCS_URL` must be a site-relative path or an http(s) URL.
 *
 * The plain name wins; the `NEXT_PUBLIC_*` spelling Biomni uses is a fallback.
 *
 * Defaults are not taste: each one is the value Biomni's own deployment ships,
 * read from the vendored `/api/config` payload (`config/biomni-live-config.json`
 * via `@/lib/runtime/biomni-config`). The two values that are *not* copied —
 * `sessionDetailSource` and `docsUrl` — are named in
 * `BIOMNI_CONFIG_DIVERGENCES` with the reason, and
 * `scripts/check-config-parity.ts` fails on any other drift.
 */

import { biomniFeature, type BiomniFeatureKey } from "@/lib/runtime/biomni-config";
import { envAutoStartDefault } from "@/lib/runtime/auto-mode";

export type SessionDetailSource = "a1" | "trace";

export type RuntimeCapabilities = {
  /** Target Atlas / MJFF embedded apps (WP6). */
  apps: boolean;
  /** Uploads, cloud drive and published results. */
  cloudStorage: boolean;
  /** Tianhe / HPC pipeline execution instead of in-process analysis. */
  hpcPipelines: boolean;
  /** Which event stream the task page treats as the session detail. */
  sessionDetailSource: SessionDetailSource;
  /** Public docs entry point. */
  docsUrl: string;
  /** Molecular drawing entry in the composer (WP7-g). */
  drawMolecule: boolean;
  /** Auto Mode toggle / auto-start (WP7-e). */
  autoMode: boolean;
  /** Recurring ("cron") tasks management surface (WP7-f / B6-2). */
  cronJobs: boolean;
  /** WP7-d / B6-1: expand a subagent's nested trace in the task timeline. */
  subagentTrace: boolean;
  /**
   * Enterprise external integrations entry in the settings connectors panel
   * (B6-6). Only the switch and the entry exist: upstream exposes the flag but
   * no integration behaviour was captured, so the manifest row stays
   * `source-insufficient`.
   */
  enterpriseExternalIntegrations: boolean;
  /**
   * B6-1: whether the subagent runtime may create children at all. Upstream
   * ships this off (`enableGeneralSubagents: false`), so the delegation route
   * answers 503 and the composer never offers a subagent.
   */
  generalSubagents: boolean;
  /** WP7-h: render `Message.ai_disclosure`. Upstream ships this off. */
  aiDisclaimer: boolean;
};

/** A switch's captured value; `null` is only legal for the tri-state keys. */
function liveFlag(key: BiomniFeatureKey): boolean {
  const value = biomniFeature(key);
  if (typeof value !== "boolean") {
    throw new Error(`config/biomni-live-config.json: features.${key} must be boolean, got ${JSON.stringify(value)}`);
  }
  return value;
}

const DEFAULTS: RuntimeCapabilities = {
  apps: liveFlag("enableApps"),
  cloudStorage: liveFlag("enableCloudStorage"),
  hpcPipelines: liveFlag("useHpcPipelines"),
  // Upstream reports "clickhouse": its session detail lives in an event store,
  // which is the role traceEvents plays here. `a1` remains a supported value and
  // both sources fall back to each other when empty (see trace-source.ts).
  sessionDetailSource: "trace",
  docsUrl: "/docs", // Divergence: upstream points at docs.biomni.phylo.bio.
  drawMolecule: liveFlag("enableDrawMoleculeWithoutUploads"),
  autoMode: liveFlag("enableAutoMode"),
  cronJobs: liveFlag("enableCronJobs"),
  subagentTrace: liveFlag("showSubagentTrace"),
  enterpriseExternalIntegrations: liveFlag("enableEnterpriseExternalIntegrations"),
  generalSubagents: liveFlag("enableGeneralSubagents"),
  aiDisclaimer: liveFlag("enableAiDisclaimer"),
};

const TRUTHY = new Set(["1", "true", "yes", "on"]);
const FALSY = new Set(["0", "false", "no", "off"]);
const SESSION_SOURCES: readonly SessionDetailSource[] = ["a1", "trace"];

/**
 * Upstream's spelling for the event-store source. Accepted so a deployment can
 * copy Biomni's value verbatim instead of silently falling back to `a1`.
 */
const SESSION_SOURCE_ALIASES: Readonly<Record<string, SessionDetailSource>> = { clickhouse: "trace" };

function firstValue(env: NodeJS.ProcessEnv, names: readonly string[]): string {
  for (const name of names) {
    const value = env[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/** Returns the override only for a recognised boolean spelling. */
function booleanFlag(env: NodeJS.ProcessEnv, names: readonly string[], fallback: boolean): boolean {
  const raw = firstValue(env, names).toLowerCase();
  if (TRUTHY.has(raw)) return true;
  if (FALSY.has(raw)) return false;
  return fallback;
}

function docsUrl(env: NodeJS.ProcessEnv): string {
  const raw = firstValue(env, ["DOCS_URL", "NEXT_PUBLIC_DOCS_URL"]);
  if (!raw) return DEFAULTS.docsUrl;
  if (raw.startsWith("/")) return raw;
  if (/^https?:\/\//i.test(raw)) return raw;
  return DEFAULTS.docsUrl;
}

export function readCapabilities(env: NodeJS.ProcessEnv = process.env): RuntimeCapabilities {
  const sessionRaw = firstValue(env, ["SESSION_DETAIL_SOURCE", "NEXT_PUBLIC_SESSION_DETAIL_SOURCE"]).toLowerCase();
  const sessionDetailSource: SessionDetailSource = (SESSION_SOURCES as readonly string[]).includes(sessionRaw)
    ? (sessionRaw as SessionDetailSource)
    : (SESSION_SOURCE_ALIASES[sessionRaw] ?? DEFAULTS.sessionDetailSource);
  return {
    apps: booleanFlag(env, ["ENABLE_APPS", "NEXT_PUBLIC_ENABLE_APPS"], DEFAULTS.apps),
    cloudStorage: booleanFlag(env, ["ENABLE_CLOUD_STORAGE", "NEXT_PUBLIC_ENABLE_CLOUD_STORAGE"], DEFAULTS.cloudStorage),
    hpcPipelines: booleanFlag(env, ["USE_HPC_PIPELINES", "NEXT_PUBLIC_USE_HPC_PIPELINES"], DEFAULTS.hpcPipelines),
    sessionDetailSource,
    docsUrl: docsUrl(env),
    drawMolecule: booleanFlag(env, ["DRAW_MOLECULE", "NEXT_PUBLIC_ENABLE_DRAW_MOLECULE"], DEFAULTS.drawMolecule),
    // Auto Mode has no approval to automate any more (the turn always runs to the
    // A1 kernel) and the composer switch is gone, so this is an upstream parity
    // flag a deployment can read back — not a UI affordance. Its default comes
    // from the env value it used to gate.
    autoMode: booleanFlag(env, ["AUTO_MODE", "NEXT_PUBLIC_ENABLE_AUTO_MODE"], envAutoStartDefault(env)),
    cronJobs: booleanFlag(env, ["ENABLE_CRON_JOBS", "NEXT_PUBLIC_ENABLE_CRON_JOBS"], DEFAULTS.cronJobs),
    subagentTrace: booleanFlag(
      env,
      ["SHOW_SUBAGENT_TRACE", "NEXT_PUBLIC_SHOW_SUBAGENT_TRACE"],
      DEFAULTS.subagentTrace,
    ),
    enterpriseExternalIntegrations: booleanFlag(
      env,
      ["ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS", "NEXT_PUBLIC_ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS"],
      DEFAULTS.enterpriseExternalIntegrations,
    ),
    generalSubagents: booleanFlag(
      env,
      ["ENABLE_GENERAL_SUBAGENTS", "NEXT_PUBLIC_ENABLE_GENERAL_SUBAGENTS"],
      DEFAULTS.generalSubagents,
    ),
    aiDisclaimer: booleanFlag(
      env,
      ["ENABLE_AI_DISCLAIMER", "NEXT_PUBLIC_ENABLE_AI_DISCLAIMER"],
      DEFAULTS.aiDisclaimer,
    ),
  };
}
