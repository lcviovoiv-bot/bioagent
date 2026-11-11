import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { AppFrame } from "../src/components/workbench/biomni/atlas/AppFrame";
import { detectAppId } from "../src/components/workbench/biomni/atlas/app-meta";

test("detectAppId reads the captured app from conversation content", () => {
  assert.equal(
    detectAppId(
      "Welcome to Target Atlas (beta): Pick a disease from the disease menu, then:\n- Filter and re-rank...",
    ),
    "target-atlas",
  );
  assert.equal(
    detectAppId(
      "Welcome to the MJFF Targets to Therapies (T2T) Parkinson's Atlas. You can:\n- Filter and re-rank...",
    ),
    "mjff",
  );
  assert.equal(detectAppId("Analyze gene expression data", "Data Analysis Complete Pipeline"), null);
  assert.equal(detectAppId("", null, undefined), null);
});

test("detectAppId lets the newest message win when several apps are mentioned", () => {
  const atlas = "Welcome to Target Atlas (beta): Pick a disease from the disease menu, then:";
  const mjff = "Welcome to the MJFF Targets to Therapies (T2T) Parkinson's Atlas. You can:";
  assert.equal(detectAppId(atlas, mjff), "mjff");
  assert.equal(detectAppId(mjff, atlas), "target-atlas");
});

test("AppFrame renders the captured app tab, index breadcrumb and loading state", () => {
  const html = renderToStaticMarkup(<AppFrame appId="target-atlas" tabTitle="Target Atlas (beta)" onClose={() => {}} />);
  assert.match(html, /Target Atlas \(beta\)/);
  assert.match(html, />index</);
  assert.match(html, /Loading app\.\.\./);
  assert.match(html, /<iframe[^>]*title="Target Atlas \(beta\)"/);
  assert.match(html, /<iframe[^>]*data-app-src="\/bioagent-apps\/atlas\/index\.html"/);
  // Collapsible: both close affordances are buttons that collapse the panel, not links away.
  assert.match(html, /<button[^>]*aria-label="关闭 Target Atlas \(beta\)"/);
  assert.match(html, /<button[^>]*aria-label="关闭应用"/);
  assert.doesNotMatch(html, /href="\/workbench"/);
});

test("AppFrame renders the MJFF bundle for the MJFF task session", () => {
  const html = renderToStaticMarkup(<AppFrame appId="mjff" tabTitle="MJFF T2T Parkinson's Atlas" onClose={() => {}} />);
  assert.match(html, /MJFF T2T Parkinson&#x27;s Atlas/);
  assert.match(html, /<iframe[^>]*data-app-src="\/bioagent-apps\/mjff\/index\.html"/);
  assert.match(html, /Loading app\..\./);
});

test("server-rendered AppFrame never fetches (bridge and query snapshot stay client-side)", () => {
  const html = renderToStaticMarkup(<AppFrame appId="mjff" tabTitle="MJFF T2T Parkinson's Atlas" />);
  assert.doesNotMatch(html, /app-query-data/);
  assert.match(html, /<iframe/);
});
