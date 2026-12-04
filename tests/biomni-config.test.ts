import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BIOMNI_CONFIG_DIVERGENCES,
  BIOMNI_FEATURE_KEYS,
  BIOMNI_LIVE_PROVENANCE,
  BIOMNI_LIVE_SCALARS,
  biomniFeature,
  readBiomniFeatures,
} from "../src/lib/runtime/biomni-config";
import { readCapabilities } from "../src/lib/runtime/capabilities";

test("the vendored payload carries all 21 live switches and its provenance", () => {
  assert.equal(BIOMNI_FEATURE_KEYS.length, 21);
  assert.equal(BIOMNI_LIVE_PROVENANCE.capturedAt, "2026-12-03");
  assert.equal(BIOMNI_LIVE_PROVENANCE.upstream.sha, "77488682d7f687486742a19f5177a1ea37cfb698");
  assert.equal(BIOMNI_LIVE_PROVENANCE.provenance.endpoint, "/api/config");
  assert.equal(BIOMNI_LIVE_SCALARS.sessionDetailSource, "clickhouse");
});

test("an empty environment resolves to the captured values", () => {
  const resolved = readBiomniFeatures({});
  for (const key of BIOMNI_FEATURE_KEYS) {
    assert.equal(resolved[key], biomniFeature(key), `features.${key} should keep the captured value`);
  }
  // 9 on / 12 off in the 2026-12-03 capture; null counts as neither.
  const on = BIOMNI_FEATURE_KEYS.filter((key) => resolved[key] === true).length;
  const off = BIOMNI_FEATURE_KEYS.filter((key) => resolved[key] === false).length;
  assert.equal(on, 9);
  assert.equal(off, 11);
  assert.deepEqual(
    BIOMNI_FEATURE_KEYS.filter((key) => resolved[key] === null),
    ["showModelSelector"],
  );
});

test("plain names win over the NEXT_PUBLIC fallback, junk keeps the captured value", () => {
  assert.equal(readBiomniFeatures({ ENABLE_APPS: "false" }).enableApps, false);
  assert.equal(readBiomniFeatures({ NEXT_PUBLIC_ENABLE_APPS: "0" }).enableApps, false);
  assert.equal(
    readBiomniFeatures({ ENABLE_APPS: "true", NEXT_PUBLIC_ENABLE_APPS: "false" }).enableApps,
    true,
  );
  // "maybe" is not a boolean spelling: the deployment default survives.
  assert.equal(readBiomniFeatures({ ENABLE_CRON_JOBS: "maybe" }).enableCronJobs, false);
  assert.equal(readBiomniFeatures({ ENABLE_APPS: "maybe" }).enableApps, true);
});

test("the live capture and readCapabilities() agree on every mapped switch", () => {
  const caps = readCapabilities({});
  assert.equal(caps.apps, biomniFeature("enableApps"));
  assert.equal(caps.cloudStorage, biomniFeature("enableCloudStorage"));
  assert.equal(caps.hpcPipelines, biomniFeature("useHpcPipelines"));
  assert.equal(caps.drawMolecule, biomniFeature("enableDrawMoleculeWithoutUploads"));
  assert.equal(caps.cronJobs, biomniFeature("enableCronJobs"));
  assert.equal(caps.subagentTrace, biomniFeature("showSubagentTrace"));
  assert.equal(
    caps.enterpriseExternalIntegrations,
    biomniFeature("enableEnterpriseExternalIntegrations"),
  );
  assert.equal(caps.autoMode, biomniFeature("enableAutoMode"));
  assert.equal(caps.generalSubagents, biomniFeature("enableGeneralSubagents"));
  assert.equal(caps.aiDisclaimer, biomniFeature("enableAiDisclaimer"));
});

test("every documented divergence is unique, typed and reasoned", () => {
  const settings = BIOMNI_CONFIG_DIVERGENCES.map((entry) => entry.setting);
  assert.equal(new Set(settings).size, settings.length, "divergence settings must be unique");
  for (const entry of BIOMNI_CONFIG_DIVERGENCES) {
    assert.ok(["decision", "gap", "agrees"].includes(entry.kind), `bad kind: ${entry.kind}`);
    assert.ok(entry.reason.trim().length > 40, `reason too thin for ${entry.setting}`);
    assert.notEqual(entry.upstream, entry.ours, `${entry.setting}: a divergence must actually differ`);
  }
});

test("the two settings BioAgent refuses to copy are documented", () => {
  const settings = new Set(BIOMNI_CONFIG_DIVERGENCES.map((entry) => entry.setting));
  assert.ok(settings.has("sessionDetailSource"));
  assert.ok(settings.has("docsUrl"));
});
