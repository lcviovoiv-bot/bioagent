/**
 * Biomni → BioAgent configuration parity gate.
 *
 * Two things this refuses to let drift:
 *
 * 1. **Value parity.** Every switch that BioAgent can already resolve
 *    (`readCapabilities()`) must ship the value Biomni's deployment ships,
 *    unless `BIOMNI_CONFIG_DIVERGENCES` documents the difference.
 * 2. **Coverage.** Every switch in the vendored `/api/config` payload must have
 *    a home: either a capability that resolves it, or a divergence entry that
 *    says why it has none. A new upstream switch therefore cannot arrive
 *    unnoticed — `patrol.py` records it, `biomni-live-config.json` gets updated,
 *    and this gate turns red until someone classifies it.
 *
 * The reference is `config/biomni-live-config.json`, refreshed from the patrol's
 * `config` face. Run with `npm run check:config-parity`.
 */

import { readCapabilities } from "../src/lib/runtime/capabilities";
import {
  BIOMNI_CONFIG_DIVERGENCES,
  BIOMNI_FEATURE_KEYS,
  BIOMNI_LIVE_PROVENANCE,
  BIOMNI_LIVE_SCALARS,
  biomniFeature,
  type BiomniFeatureKey,
} from "../src/lib/runtime/biomni-config";

/** Capability field → the live switch it is supposed to mirror. */
const MAPPED: Readonly<Record<string, BiomniFeatureKey>> = {
  apps: "enableApps",
  cloudStorage: "enableCloudStorage",
  hpcPipelines: "useHpcPipelines",
  drawMolecule: "enableDrawMoleculeWithoutUploads",
  cronJobs: "enableCronJobs",
  subagentTrace: "showSubagentTrace",
  enterpriseExternalIntegrations: "enableEnterpriseExternalIntegrations",
  generalSubagents: "enableGeneralSubagents",
  aiDisclaimer: "enableAiDisclaimer",
  autoMode: "enableAutoMode",
};

const errors: string[] = [];
const documented = new Set(BIOMNI_CONFIG_DIVERGENCES.map((entry) => entry.setting));

// An empty env is the deployment-with-no-overrides case: exactly the defaults.
const capabilities = readCapabilities({} as NodeJS.ProcessEnv);

for (const [field, key] of Object.entries(MAPPED)) {
  const upstream = biomniFeature(key);
  if (typeof upstream !== "boolean") {
    errors.push(`features.${key} is ${JSON.stringify(upstream)}; a mapped switch must be boolean.`);
    continue;
  }
  const ours = (capabilities as unknown as Record<string, unknown>)[field];
  if (ours === upstream) continue;
  if (documented.has(`features.${key}`)) continue;
  errors.push(
    `capabilities.${field} is ${String(ours)} but Biomni ships ${String(upstream)} ` +
      `(features.${key}). Either align the default or add a BIOMNI_CONFIG_DIVERGENCES entry.`,
  );
}

// Scalar settings that BioAgent resolves through the same registry.
const scalarFields: readonly [string, string][] = [
  ["sessionDetailSource", "sessionDetailSource"],
  ["docsUrl", "docsUrl"],
];
for (const [field, label] of scalarFields) {
  const upstream = (BIOMNI_LIVE_SCALARS as unknown as Record<string, unknown>)[label];
  const ours = (capabilities as unknown as Record<string, unknown>)[field];
  if (ours === upstream) continue;
  if (documented.has(label)) continue;
  errors.push(
    `capabilities.${field} is ${JSON.stringify(ours)} but Biomni ships ${JSON.stringify(upstream)}; ` +
      `add a BIOMNI_CONFIG_DIVERGENCES entry for "${label}".`,
  );
}

// Coverage: every live switch needs a resolver or a note.
const mappedKeys = new Set<BiomniFeatureKey>(Object.values(MAPPED));
for (const key of BIOMNI_FEATURE_KEYS) {
  if (mappedKeys.has(key)) continue;
  if (documented.has(`features.${key}`)) continue;
  errors.push(
    `features.${key} exists upstream but BioAgent neither resolves it nor documents the gap. ` +
      `Add it to readCapabilities() or to BIOMNI_CONFIG_DIVERGENCES.`,
  );
}

if (errors.length > 0) {
  console.error("Biomni config parity failed:");
  for (const line of errors) console.error(`  ${line}`);
  process.exit(1);
}

console.log(
  `Biomni config parity holds — ${BIOMNI_FEATURE_KEYS.length} switches from the ${BIOMNI_LIVE_PROVENANCE.capturedAt} ` +
    `capture (upstream ${BIOMNI_LIVE_PROVENANCE.upstream.sha.slice(0, 8)}): ` +
    `${Object.keys(MAPPED).length} mapped, ${BIOMNI_FEATURE_KEYS.length - Object.keys(MAPPED).length} documented.`,
);
