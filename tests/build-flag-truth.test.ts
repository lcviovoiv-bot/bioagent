import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BUILD_FLAG_REGISTRY, type BuildFlagEntry } from "../src/lib/agent/biomni/build-flag-truth";

type CsvRow = { flag: string; group: string };

function readFlagCsv(): CsvRow[] {
  const raw = readFileSync(
    resolve("docs/biomni-rebuild/biomni-deep-audit-20261108/data/flags-35.csv"),
    "utf8",
  ).replace(/^\uFEFF/, "");
  return raw
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.startsWith('"flag"'))
    .map((line) => {
      const [flag, group] = line.replaceAll('"', "").split(",");
      return { flag: flag.trim(), group: group.trim() };
    });
}

function byKey(entry: BuildFlagEntry): string {
  return entry.key;
}

test("the registry covers exactly the 35 bundle switches, same keys and groups as flags-35.csv", () => {
  const rows = readFlagCsv();
  assert.equal(rows.length, 35);
  assert.equal(BUILD_FLAG_REGISTRY.length, 35);
  assert.deepEqual(
    [...BUILD_FLAG_REGISTRY].map(byKey).sort(),
    rows.map((r) => r.flag).sort(),
  );
  for (const row of rows) {
    const entry = BUILD_FLAG_REGISTRY.find((e) => e.key === row.flag);
    assert.ok(entry, `missing entry for ${row.flag}`);
    assert.equal(entry.group, row.group, `group mismatch for ${row.flag}`);
  }
  const groups = new Set(BUILD_FLAG_REGISTRY.map((e) => e.group));
  assert.deepEqual([...groups].sort(), ["billing", "capability", "compliance", "enterprise", "observability", "ops"]);
});

test("value provenance is honest: inferred values carry evidence, unknowns carry nothing", () => {
  for (const entry of BUILD_FLAG_REGISTRY) {
    if (entry.provenance === "inferred") {
      assert.notEqual(entry.biomniValue, null, `${entry.key}: inferred without a value`);
      assert.ok(entry.evidence, `${entry.key}: inferred without evidence`);
      assert.ok(existsSync(resolve(entry.evidence)), `${entry.key}: evidence not in repo: ${entry.evidence}`);
    } else {
      assert.equal(entry.biomniValue, null, `${entry.key}: unknown must not claim a value`);
      assert.equal(entry.evidence, "", `${entry.key}: unknown must not claim evidence`);
    }
  }
  const inferred = BUILD_FLAG_REGISTRY.filter((e) => e.provenance === "inferred");
  assert.ok(inferred.length >= 8, "the evidenced set is expected to be the captured UI/behaviour set");
});

test("gating claims are honest: a reader file exists only where one is cited, and defaults only where gated", () => {
  for (const entry of BUILD_FLAG_REGISTRY) {
    if (entry.bioagentReader === "none") {
      assert.equal(entry.gated, false, `${entry.key}: none cannot be gated`);
      assert.equal(entry.ourDefault, null, `${entry.key}: none cannot claim a default`);
    } else {
      assert.ok(existsSync(resolve(entry.bioagentReader)), `${entry.key}: reader missing: ${entry.bioagentReader}`);
    }
    if (!entry.gated) {
      assert.equal(entry.ourDefault, null, `${entry.key}: not gated must not claim a default`);
    }
    assert.ok(["replicate", "not-adopted"].includes(entry.decision));
    assert.ok(entry.note.length > 0);
  }
});

test("gated defaults match the readers' actual behaviour", async () => {
  const { readCapabilities } = await import("../src/lib/runtime/capabilities");
  const { readMaintenanceConfig } = await import("../src/lib/runtime/maintenance");
  const { readAnalyticsConfig } = await import("../src/lib/runtime/analytics");
  const { readEnterpriseNotices } = await import("../src/lib/runtime/enterprise-notices");
  const { readEuAiActControls } = await import("../src/lib/runtime/eu-ai-act");

  const value = (key: string) => BUILD_FLAG_REGISTRY.find((e) => e.key === key)!.ourDefault;

  const caps = readCapabilities({});
  assert.equal(value("NEXT_PUBLIC_ENABLE_APPS"), caps.apps);
  assert.equal(value("NEXT_PUBLIC_ENABLE_CLOUD_STORAGE"), caps.cloudStorage);
  assert.equal(value("NEXT_PUBLIC_USE_HPC_PIPELINES"), caps.hpcPipelines);
  assert.equal(value("NEXT_PUBLIC_SESSION_DETAIL_SOURCE"), caps.sessionDetailSource);
  assert.equal(value("NEXT_PUBLIC_DOCS_URL"), caps.docsUrl);
  assert.equal(value("NEXT_PUBLIC_ENABLE_DRAW_MOLECULE"), caps.drawMolecule);
  assert.equal(value("NEXT_PUBLIC_ENABLE_AUTO_MODE"), caps.autoMode);
  assert.equal(value("NEXT_PUBLIC_ENABLE_CRON_JOBS"), caps.cronJobs);
  assert.equal(value("NEXT_PUBLIC_SHOW_SUBAGENT_TRACE"), caps.subagentTrace);
  assert.equal(value("NEXT_PUBLIC_ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS"), caps.enterpriseExternalIntegrations);

  const maintenance = readMaintenanceConfig({});
  assert.equal(value("NEXT_PUBLIC_MAINTENANCE_MODE"), maintenance.enabled);
  assert.equal(value("NEXT_PUBLIC_MAINTENANCE_MESSAGE"), maintenance.message);
  assert.equal(value("NEXT_PUBLIC_MAINTENANCE_END_TIME"), maintenance.endTime);

  const analytics = readAnalyticsConfig({});
  assert.equal(value("NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS"), analytics.enabled);
  assert.equal(value("NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE"), analytics.rawTokenUsage);

  const notices = readEnterpriseNotices({});
  assert.equal(value("NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE"), notices.uploadNotice);
  assert.equal(value("NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE_MODE"), notices.uploadNoticeMode);
  assert.equal(value("NEXT_PUBLIC_ENTERPRISE_ONBOARDING_NOTICE"), notices.onboardingNotice);
  assert.equal(value("NEXT_PUBLIC_ENTERPRISE_SIGNAL_SOURCE"), notices.signalSource);

  const eu = readEuAiActControls({});
  assert.equal(value("NEXT_PUBLIC_EU_AI_ACT_CONTROLS"), eu.enabled);
});
