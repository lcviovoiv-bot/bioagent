import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { LocaleProvider } from "../src/lib/i18n";
import { PersonalizationPanel } from "../src/components/workbench/biomni/settings-panels";
import { SkillsView } from "../src/components/workbench/biomni/SkillsView";

const router = {} as NonNullable<React.ContextType<typeof AppRouterContext>>;

function zh(node: React.ReactNode): string {
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <LocaleProvider initialLocale="zh">{node}</LocaleProvider>
    </AppRouterContext.Provider>,
  );
}

test("personalization theme buttons use the captured accessible names", () => {
  const html = zh(<PersonalizationPanel />);
  assert.match(html, /aria-label="经典 粗黑边框搭配主色调强调"/);
  assert.match(html, /aria-label="现代 柔和灰色边框，更轻盈的外观"/);
  assert.match(html, /aria-label="Expand for multiline"/);
  assert.match(html, /粗黑边框搭配主色调强调/);
  assert.match(html, /柔和灰色边框，更轻盈的外观/);
});

test("skill source chips and the enabled toggle use the captured names", () => {
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <LocaleProvider initialLocale="en"><SkillsView /></LocaleProvider>
    </AppRouterContext.Provider>,
  );
  assert.match(html, /aria-label="Mine 0"/);
  assert.match(html, /aria-label="Team 0"/);
  assert.match(html, /aria-label="Community 0"/);
  assert.match(html, /aria-label="Enabled Disable"/);
});
