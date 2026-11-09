import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { EuAiActNotice } from "../src/components/runtime/eu-ai-act-notice";
import type { EuAiActControls } from "../src/lib/runtime/eu-ai-act";

const ON_AUTO: EuAiActControls = { enabled: true, regionNotice: "auto", exportDeclaration: true };
const ON_ALWAYS: EuAiActControls = { ...ON_AUTO, regionNotice: "always" };
const OFF: EuAiActControls = { enabled: false, regionNotice: "auto", exportDeclaration: false };

test("with the controls off the region notice renders nothing", () => {
  assert.equal(
    renderToStaticMarkup(<EuAiActNotice config={OFF} languages={["de-DE"]} locale="zh" />),
    "",
  );
});

test("without an injected config the server renders nothing (no env inlining)", () => {
  assert.equal(renderToStaticMarkup(<EuAiActNotice />), "");
});

test("an EU browser locale shows the notice while the flags are enabled", () => {
  const html = renderToStaticMarkup(
    <EuAiActNotice config={ON_AUTO} languages={["en-US", "de-DE"]} locale="zh" />,
  );
  assert.ok(html.includes('data-eu-ai-act-notice="true"'));
  assert.ok(html.includes('role="status"'));
  assert.ok(html.includes("EU AI Act 透明度"));
  assert.ok(html.includes("AI 声明文件"));
  assert.ok(html.includes("关闭 EU AI Act 提示"));
});

test("a non-EU browser locale shows nothing in auto mode", () => {
  assert.equal(
    renderToStaticMarkup(<EuAiActNotice config={ON_AUTO} languages={["en-US", "zh-CN"]} locale="zh" />),
    "",
  );
});

test("auto mode without any locale evidence stays quiet", () => {
  assert.equal(renderToStaticMarkup(<EuAiActNotice config={ON_AUTO} languages={[]} locale="zh" />), "");
});

test("always mode shows the notice regardless of locale; off mode never does", () => {
  const always = renderToStaticMarkup(<EuAiActNotice config={ON_ALWAYS} languages={["ja-JP"]} locale="en" />);
  assert.ok(always.includes("EU AI Act transparency"));
  assert.ok(always.includes("EU AI Act transparency controls"));
  const off = renderToStaticMarkup(
    <EuAiActNotice config={{ ...ON_AUTO, regionNotice: "off" }} languages={["de-DE"]} locale="zh" />,
  );
  assert.equal(off, "");
});

test("English copy renders when the locale is en", () => {
  const html = renderToStaticMarkup(
    <EuAiActNotice config={ON_ALWAYS} languages={["fr-FR"]} locale="en" />,
  );
  assert.ok(html.includes("Dismiss EU AI Act notice"));
  assert.ok(html.includes("AI declaration file"));
  assert.ok(!html.includes("AI 声明文件"));
});
