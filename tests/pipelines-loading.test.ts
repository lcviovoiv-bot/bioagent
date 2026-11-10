import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PipelinesLoading } from "../src/components/workbench/biomni/PipelinesLoading";

test("/pipelines renders a first-screen loading state before the grid (B1-3)", () => {
  const html = renderToStaticMarkup(React.createElement(PipelinesLoading));
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /role="status"/);
  assert.match(html, /加载中…/);
  // Skeleton only: the first paint must not claim the reference data is ready.
  assert.doesNotMatch(html, /fetchngs/);
});
