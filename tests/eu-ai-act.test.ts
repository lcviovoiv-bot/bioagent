import { test } from "node:test";
import assert from "node:assert/strict";
import { readEuAiActControls } from "../src/lib/runtime/eu-ai-act";
import {
  AI_DECLARATION_HEADER,
  AI_DECLARATION_HEADER_FILE,
  AI_DECLARATION_HEADER_VALUE,
  EU_EXPORT_DECLARATION_FILENAME,
  aiDeclarationHeaders,
  aiExportDeclarationText,
  euAiActDismissKey,
  euAiActNoticeCopy,
  isEuLocale,
  shouldShowEuRegionNotice,
} from "../src/lib/runtime/eu-ai-act-view";

const OFF = { enabled: false, regionNotice: "auto", exportDeclaration: false } as const;

test("the controls are off unless explicitly enabled", () => {
  assert.deepEqual(readEuAiActControls({}), OFF);
  assert.equal(readEuAiActControls({ EU_AI_ACT_CONTROLS: "maybe" }).enabled, false);
  assert.equal(readEuAiActControls({ EU_AI_ACT_CONTROLS: "false" }).enabled, false);
});

test("the flag accepts the usual truthy spellings and the Biomni fallback", () => {
  assert.equal(readEuAiActControls({ EU_AI_ACT_CONTROLS: "true" }).enabled, true);
  assert.equal(readEuAiActControls({ EU_AI_ACT_CONTROLS: "1" }).enabled, true);
  assert.equal(readEuAiActControls({ NEXT_PUBLIC_EU_AI_ACT_CONTROLS: "on" }).enabled, true);
  const mixed = readEuAiActControls({ EU_AI_ACT_CONTROLS: "false", NEXT_PUBLIC_EU_AI_ACT_CONTROLS: "true" });
  assert.equal(mixed.enabled, false, "the plain name wins");
});

test("the export declaration is tied to the flag", () => {
  assert.equal(readEuAiActControls({}).exportDeclaration, false);
  assert.equal(readEuAiActControls({ EU_AI_ACT_CONTROLS: "true" }).exportDeclaration, true);
});

test("region notice defaults to auto, accepts the enum, fails closed on a typo", () => {
  assert.equal(readEuAiActControls({}).regionNotice, "auto");
  assert.equal(readEuAiActControls({ EU_AI_ACT_REGION_NOTICE: "ALWAYS" }).regionNotice, "always");
  assert.equal(readEuAiActControls({ EU_AI_ACT_REGION_NOTICE: "off" }).regionNotice, "off");
  assert.equal(readEuAiActControls({ EU_AI_ACT_REGION_NOTICE: "auto" }).regionNotice, "auto");
  assert.equal(readEuAiActControls({ EU_AI_ACT_REGION_NOTICE: "modal" }).regionNotice, "off");
  assert.equal(
    readEuAiActControls({ NEXT_PUBLIC_EU_AI_ACT_REGION_NOTICE: "always" }).regionNotice,
    "always",
  );
});

test("a malformed environment never throws", () => {
  assert.doesNotThrow(() =>
    readEuAiActControls({ EU_AI_ACT_CONTROLS: "\u0000", EU_AI_ACT_REGION_NOTICE: "::::" }),
  );
});

test("EU/EEA regions are detected from the locale region subtag only", () => {
  for (const tag of ["de-DE", "fr-FR", "en-IE", "pt-PT", "es-ES", "nl-NL", "nb-NO", "is-IS", "de_AT"]) {
    assert.equal(isEuLocale(tag), true, tag);
  }
  for (const tag of ["en-US", "fr-CA", "en-GB", "de-CH", "zh-CN", "ja-JP", "de", "", "  "]) {
    assert.equal(isEuLocale(tag), false, tag);
  }
});

test("the region notice combines the flag, the mode and the browser languages", () => {
  assert.equal(shouldShowEuRegionNotice({ enabled: false, regionNotice: "always" }, ["de-DE"]), false);
  assert.equal(shouldShowEuRegionNotice({ enabled: true, regionNotice: "off" }, ["de-DE"]), false);
  assert.equal(shouldShowEuRegionNotice({ enabled: true, regionNotice: "always" }, []), true);
  assert.equal(shouldShowEuRegionNotice({ enabled: true, regionNotice: "auto" }, ["en-US", "fr-FR"]), true);
  assert.equal(shouldShowEuRegionNotice({ enabled: true, regionNotice: "auto" }, ["en-US", "zh-CN"]), false);
  assert.equal(shouldShowEuRegionNotice({ enabled: true, regionNotice: "auto" }, []), false);
});

test("notice copy is localized and complete", () => {
  const zh = euAiActNoticeCopy("zh");
  const en = euAiActNoticeCopy("en");
  assert.ok(zh.label.includes("EU AI Act"));
  assert.ok(zh.message.includes("AI 声明"));
  assert.ok(en.message.includes("AI declaration"));
  assert.notEqual(zh.message, en.message);
});

test("the export declaration is deterministic, bilingual and timestamped", () => {
  const at = new Date("2026-11-10T00:00:00.000Z");
  const text = aiExportDeclarationText(at);
  assert.equal(text, aiExportDeclarationText(new Date("2026-11-10T00:00:00.000Z")));
  assert.ok(text.includes("AI GENERATED CONTENT DECLARATION"));
  assert.ok(text.includes("AI 生成内容声明"));
  assert.ok(text.includes("2026-11-10T00:00:00.000Z"));
  assert.notEqual(text, aiExportDeclarationText(new Date("2026-11-11T00:00:00.000Z")));
  assert.ok(aiExportDeclarationText().includes("Generated at (UTC)"));
});

test("an invalid generation date falls back to the epoch instead of NaN", () => {
  assert.ok(aiExportDeclarationText(new Date(Number.NaN)).includes("1970-01-01T00:00:00.000Z"));
});

test("declaration headers are additive and machine-readable", () => {
  assert.deepEqual(aiDeclarationHeaders(false), {});
  assert.deepEqual(aiDeclarationHeaders(true), {
    [AI_DECLARATION_HEADER]: AI_DECLARATION_HEADER_VALUE,
    [AI_DECLARATION_HEADER_FILE]: EU_EXPORT_DECLARATION_FILENAME,
  });
  assert.equal(EU_EXPORT_DECLARATION_FILENAME, "AI-DECLARATION.txt");
});

test("the dismissal key is scoped to the configured mode", () => {
  assert.equal(euAiActDismissKey({ regionNotice: "auto" }), "eu-ai-act-notice-dismissed:auto");
  assert.notEqual(euAiActDismissKey({ regionNotice: "auto" }), euAiActDismissKey({ regionNotice: "always" }));
});

test("/api/health exposes the euAiAct blob additively", async () => {
  const keys = [
    "EU_AI_ACT_CONTROLS",
    "EU_AI_ACT_REGION_NOTICE",
    "NEXT_PUBLIC_EU_AI_ACT_CONTROLS",
    "NEXT_PUBLIC_EU_AI_ACT_REGION_NOTICE",
  ];
  const saved = keys.map((key) => [key, process.env[key]] as const);
  for (const key of keys) delete process.env[key];
  try {
    const { GET } = await import("../src/app/api/health/route");
    const response = await GET();
    const body = (await response.json()) as { euAiAct?: unknown };
    assert.deepEqual(body.euAiAct, OFF);
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
