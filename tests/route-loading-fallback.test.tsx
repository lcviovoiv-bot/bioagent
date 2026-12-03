/**
 * Route-level loading fallbacks: localized copy and an announced busy state.
 *
 * This file used to render `src/app/skills/[id]/loading.tsx`. That shell is gone
 * on purpose — a route-level `loading.tsx` wraps the whole page in a streaming
 * Suspense boundary, so the first screen becomes a skeleton and the real content
 * only appears if the two inline activation scripts at the end of the response
 * run (see docs/biomni-parity/D1-ROOTCAUSE.md and
 * tests/skill-detail-no-loading-shell.test.ts). `/pipelines` keeps its fallback
 * because its grid streams while the chrome stays put, so the same contract is
 * pinned against the surviving route instead of a deleted module.
 */
import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import Loading from "../src/app/pipelines/loading";
import { LocaleProvider } from "../src/lib/i18n";

test("the pipelines route loading fallback announces loading in both languages", () => {
  for (const [locale, copy] of [["zh", "加载中…"], ["en", "Loading…"]] as const) {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={{} as NonNullable<React.ContextType<typeof AppRouterContext>>}>
        <LocaleProvider initialLocale={locale}><Loading /></LocaleProvider>
      </AppRouterContext.Provider>,
    );
    assert.match(html, /role="status"/);
    assert.match(html, /aria-busy="true"/);
    assert.ok(html.includes(copy), `missing ${locale} copy`);
    // The fallback keeps the page frame instead of replacing the chrome with a
    // bare spinner; the frame is the piece both locales share.
    assert.match(html, /data-testid="pipelines-loading"/);
  }
});
