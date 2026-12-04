import { test } from "node:test";
import assert from "node:assert/strict";
import { readCapabilities } from "../src/lib/runtime/capabilities";

test("defaults mirror the deployed Biomni config", () => {
  // Values come from config/biomni-live-config.json (the 2026-12-03 /api/config
  // capture). sessionDetailSource and docsUrl are the documented divergences.
  assert.deepEqual(readCapabilities({}), {
    apps: true,
    cloudStorage: true,
    hpcPipelines: true,
    sessionDetailSource: "trace",
    docsUrl: "/docs",
    drawMolecule: false,
    autoMode: true,
    cronJobs: false,
    subagentTrace: false,
    enterpriseExternalIntegrations: false,
    generalSubagents: false,
    aiDisclaimer: false,
  });
});

test("boolean flags accept the usual spellings and fall back on junk", () => {
  assert.equal(readCapabilities({ ENABLE_APPS: "false" }).apps, false);
  assert.equal(readCapabilities({ ENABLE_CLOUD_STORAGE: "0" }).cloudStorage, false);
  assert.equal(readCapabilities({ USE_HPC_PIPELINES: "no" }).hpcPipelines, false);
  // Unknown spelling keeps the default instead of silently disabling a feature.
  assert.equal(readCapabilities({ ENABLE_APPS: "maybe" }).apps, true);
});

test("molecular drawing is off unless explicitly enabled", () => {
  assert.equal(readCapabilities({}).drawMolecule, false);
  assert.equal(readCapabilities({ DRAW_MOLECULE: "true" }).drawMolecule, true);
  assert.equal(readCapabilities({ NEXT_PUBLIC_ENABLE_DRAW_MOLECULE: "1" }).drawMolecule, true);
});

test("auto mode follows the flag, defaulting on like today's toggle", () => {
  assert.equal(readCapabilities({}).autoMode, true);
  assert.equal(readCapabilities({ AUTO_MODE: "false" }).autoMode, false);
  assert.equal(readCapabilities({ NEXT_PUBLIC_ENABLE_AUTO_MODE: "0" }).autoMode, false);
});

test("cron jobs follow Biomni's default (off) and accept both spellings", () => {
  assert.equal(readCapabilities({}).cronJobs, false);
  assert.equal(readCapabilities({ ENABLE_CRON_JOBS: "true" }).cronJobs, true);
  assert.equal(readCapabilities({ NEXT_PUBLIC_ENABLE_CRON_JOBS: "1" }).cronJobs, true);
  assert.equal(readCapabilities({ ENABLE_CRON_JOBS: "maybe" }).cronJobs, false);
});

test("subagent trace expansion is off unless explicitly enabled", () => {
  assert.equal(readCapabilities({}).subagentTrace, false);
  assert.equal(readCapabilities({ SHOW_SUBAGENT_TRACE: "true" }).subagentTrace, true);
  assert.equal(readCapabilities({ NEXT_PUBLIC_SHOW_SUBAGENT_TRACE: "1" }).subagentTrace, true);
  assert.equal(readCapabilities({ SHOW_SUBAGENT_TRACE: "maybe" }).subagentTrace, false);
  // The plain name wins over the NEXT_PUBLIC fallback.
  assert.equal(
    readCapabilities({ SHOW_SUBAGENT_TRACE: "false", NEXT_PUBLIC_SHOW_SUBAGENT_TRACE: "true" }).subagentTrace,
    false,
  );
});

test("enterprise external integrations stay off unless explicitly enabled (B6-6)", () => {
  assert.equal(readCapabilities({}).enterpriseExternalIntegrations, false);
  assert.equal(
    readCapabilities({ ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS: "true" }).enterpriseExternalIntegrations,
    true,
  );
  assert.equal(
    readCapabilities({ NEXT_PUBLIC_ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS: "1" }).enterpriseExternalIntegrations,
    true,
  );
});

test("session detail source accepts the known enum plus upstream's clickhouse", () => {
  assert.equal(readCapabilities({ SESSION_DETAIL_SOURCE: "TRACE" }).sessionDetailSource, "trace");
  assert.equal(readCapabilities({ SESSION_DETAIL_SOURCE: "a1" }).sessionDetailSource, "a1");
  // Upstream's literal value resolves to the event-stream source instead of falling back.
  assert.equal(readCapabilities({ SESSION_DETAIL_SOURCE: "clickhouse" }).sessionDetailSource, "trace");
  assert.equal(
    readCapabilities({ NEXT_PUBLIC_SESSION_DETAIL_SOURCE: "clickhouse" }).sessionDetailSource,
    "trace",
  );
  // Unknown values keep the default, which is now upstream's event-stream source.
  assert.equal(readCapabilities({ SESSION_DETAIL_SOURCE: "legacy" }).sessionDetailSource, "trace");
  assert.equal(readCapabilities({ SESSION_DETAIL_SOURCE: "  " }).sessionDetailSource, "trace");
});

test("docs url accepts a site path or an http(s) url only", () => {
  assert.equal(readCapabilities({ DOCS_URL: "/handbook" }).docsUrl, "/handbook");
  assert.equal(readCapabilities({ DOCS_URL: "https://docs.example.com/bio" }).docsUrl, "https://docs.example.com/bio");
  assert.equal(readCapabilities({ DOCS_URL: "javascript:alert(1)" }).docsUrl, "/docs");
  assert.equal(readCapabilities({ DOCS_URL: "docs" }).docsUrl, "/docs");
});

test("Biomni NEXT_PUBLIC names work as a fallback and lose to the plain names", () => {
  assert.deepEqual(readCapabilities({ NEXT_PUBLIC_ENABLE_APPS: "false" }).apps, false);
  const mixed = readCapabilities({
    NEXT_PUBLIC_USE_HPC_PIPELINES: "false",
    USE_HPC_PIPELINES: "true",
  });
  assert.equal(mixed.hpcPipelines, true);
});

test("a malformed environment never throws", () => {
  assert.doesNotThrow(() =>
    readCapabilities({
      ENABLE_APPS: "\u0000",
      SESSION_DETAIL_SOURCE: "?",
      DOCS_URL: "::::",
    }),
  );
});
