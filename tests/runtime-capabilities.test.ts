import { test } from "node:test";
import assert from "node:assert/strict";
import { readCapabilities } from "../src/lib/runtime/capabilities";

test("defaults follow Biomni's configuration where evidenced (build-flag-truth)", () => {
  assert.deepEqual(readCapabilities({}), {
    apps: true,
    cloudStorage: true,
    hpcPipelines: true,
    sessionDetailSource: "a1",
    docsUrl: "/docs",
    drawMolecule: true,
    autoMode: true,
    cronJobs: true,
    subagentTrace: false,
    enterpriseExternalIntegrations: false,
  });
});

test("boolean flags accept the usual spellings and fall back on junk", () => {
  assert.equal(readCapabilities({ ENABLE_APPS: "false" }).apps, false);
  assert.equal(readCapabilities({ ENABLE_CLOUD_STORAGE: "0" }).cloudStorage, false);
  assert.equal(readCapabilities({ USE_HPC_PIPELINES: "no" }).hpcPipelines, false);
  // Unknown spelling keeps the default instead of silently disabling a feature.
  assert.equal(readCapabilities({ ENABLE_APPS: "maybe" }).apps, true);
});

test("molecular drawing is on by default (Biomni config, 2026-11-17 evidence) and can be switched off", () => {
  assert.equal(readCapabilities({}).drawMolecule, true);
  assert.equal(readCapabilities({ DRAW_MOLECULE: "false" }).drawMolecule, false);
  assert.equal(readCapabilities({ NEXT_PUBLIC_ENABLE_DRAW_MOLECULE: "0" }).drawMolecule, false);
  // Junk falls back to the default instead of silently disabling the feature.
  assert.equal(readCapabilities({ DRAW_MOLECULE: "maybe" }).drawMolecule, true);
});

test("auto mode follows the flag, defaulting on like today's toggle", () => {
  assert.equal(readCapabilities({}).autoMode, true);
  assert.equal(readCapabilities({ AUTO_MODE: "false" }).autoMode, false);
  assert.equal(readCapabilities({ NEXT_PUBLIC_ENABLE_AUTO_MODE: "0" }).autoMode, false);
});

test("cron jobs default on and accept both spellings", () => {
  assert.equal(readCapabilities({}).cronJobs, true);
  assert.equal(readCapabilities({ ENABLE_CRON_JOBS: "false" }).cronJobs, false);
  assert.equal(readCapabilities({ NEXT_PUBLIC_ENABLE_CRON_JOBS: "0" }).cronJobs, false);
  assert.equal(readCapabilities({ ENABLE_CRON_JOBS: "maybe" }).cronJobs, true);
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

test("session detail source only accepts the known enum", () => {
  assert.equal(readCapabilities({ SESSION_DETAIL_SOURCE: "TRACE" }).sessionDetailSource, "trace");
  assert.equal(readCapabilities({ SESSION_DETAIL_SOURCE: "legacy" }).sessionDetailSource, "a1");
  assert.equal(readCapabilities({ SESSION_DETAIL_SOURCE: "  " }).sessionDetailSource, "a1");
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
