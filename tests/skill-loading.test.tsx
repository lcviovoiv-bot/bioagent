import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import Loading from "../src/app/skills/[id]/loading";
import { LocaleProvider } from "../src/lib/i18n";

test("skill route loading fallback announces loading in both languages", () => {
  for (const [locale, copy] of [["zh", "正在加载技能…"], ["en", "Loading skill..."]] as const) {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={{} as NonNullable<React.ContextType<typeof AppRouterContext>>}>
        <LocaleProvider initialLocale={locale}><Loading /></LocaleProvider>
      </AppRouterContext.Provider>,
    );
    assert.match(html, /role="status"/);
    assert.match(html, /aria-busy="true"/);
    assert.ok(html.includes(copy));
  }
});
