import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { AtlasDashboard, AtlasView, loadAtlasData, selectLoad } from "../src/components/workbench/biomni/AtlasView";
import type { AtlasPayload } from "../src/lib/atlas/serve";
import { withAppRouter } from "./support/app-router-stub";

const payload = (): AtlasPayload => ({
  appId: "target-atlas",
  name: "Target Atlas",
  mode: "demo",
  dataset: { sourceId: "synthetic-validation", version: "demo-2026.11", rightsHolder: "fixture", licenseRef: "synthetic-no-rights", attribution: "合成数据，不得用于决策。", termsRef: "demo://terms", scope: "synthetic", use: "validation" },
  authorization: { grantId: "grant-demo", purpose: "internal_validation", scopes: ["display"], issuedAt: "2026-11-01T00:00:00Z", expiresAt: "2027-11-01T00:00:00Z", issuedBy: "test" },
  methodology: { name: "Atlas weighted mean", version: "1.0.0", definitionRef: "demo://method", denominator: "权重之和", aggregation: "weighted_mean", normalization: "precomputed_unit", missingPolicy: "exclude_missing", valueSource: "dimension_values", weights: { a: 1 }, methodDigest: "c".repeat(64) },
  dimensions: [{ id: "a", label: "遗传关联", weight: 1, evidenceIds: ["e1"] }],
  targets: [{ id: "T1", label: "T1", proteinClass: "synthetic", score: 0.8, rank: 1, derived: true, covered: 1, total: 1, values: { a: 0.8 }, contributions: [{ dimensionId: "a", value: 0.8, weight: 1, weighted: 0.8 }] }],
  evidence: [{ id: "e1", targetId: "T1", dimensionId: "a", assertion: "合成断言", citationIds: ["c1"], gaps: [], confidence: "low", citations: [{ id: "c1", sourceId: "synthetic-validation", version: "demo-2026.11", locator: "demo://row/1" }] }],
  provenance: { datasetSha256: "d".repeat(64), grantSha256: "e".repeat(64), methodDigest: "c".repeat(64), servedAt: "2026-11-05T00:00:00Z" },
  notices: ["演示数据：不含真实队列。"],
});

test("a late response cannot be applied to another application", () => {
  const old = { appId: "target-atlas", load: { status: "unavailable" as const, message: "旧响应" } };
  assert.equal(selectLoad(old, "mjff"), null);
  assert.deepEqual(selectLoad(old, "target-atlas"), old.load);
  assert.equal(selectLoad(null, "mjff"), null);
});

test("status responses render safe Chinese messages and application titles", async () => {
  const original = globalThis.fetch;
  try {
    for (const [response, expected] of [
      [new Response(null, { status: 403 }), "您没有权限查看此应用。"],
      [new Response(null, { status: 503 }), "服务暂不可用，请稍后重试。"],
      [Response.json({ status: "unavailable", reason: { arbitrary: true } }), "应用暂不可用。"],
      [Response.json({ status: "unavailable", reason: "缺少数据来源授权，已停止展示。" }), "缺少数据来源授权，已停止展示。"],
    ] as const) {
      globalThis.fetch = (async () => response) as typeof fetch;
      const load = await loadAtlasData("mjff", new AbortController().signal);
      assert.equal(load.status, "unavailable");
      if (load.status === "unavailable") assert.equal(load.message, expected);
    }
    // Both app pages render the chat column, which calls useRouter().
    assert.match(renderToStaticMarkup(withAppRouter(<AtlasView appId="target-atlas" />)), /Target Atlas/);
    assert.match(renderToStaticMarkup(withAppRouter(<AtlasView appId="mjff" />)), /MJFF T2T Parkinson/);
  } finally { globalThis.fetch = original; }
});

test("an available payload renders license, method, ranking and evidence", () => {
  const html = renderToStaticMarkup(<AtlasDashboard payload={payload()} />);
  assert.match(html, /数据来源与许可/);
  assert.match(html, /synthetic-no-rights/);
  assert.match(html, /评分方法/);
  assert.match(html, /加权平均/);
  assert.match(html, /遗传关联/);
  assert.match(html, /0\.80/);
  assert.match(html, /演示数据/);
  assert.match(html, /grant-demo/);
});

const decodedPayload = (): AtlasPayload => ({
  ...payload(),
  appId: "mjff",
  name: "MJFF T2T Parkinson's Atlas",
  methodology: {
    ...payload().methodology,
    valueSource: "colormap_decoded",
    decode: {
      basis: "heatmap_palette",
      capturePath: "docs/biomni-rebuild/evidence/rea-apps-20261027/dom/ui__app_mjff_t2t_parkinsons__iframe.html",
      captureSha256: "f".repeat(64),
      paletteColours: 352,
      excludedFills: 0,
      transfer: [[0, 0], [0.5, 0.5], [1, 1]],
      fit: { rows: 229, pearson: 0.985, rmse: 0.03, maxAbs: 0.093 },
    },
  },
  targets: [{ ...payload().targets[0], publishedScore: 0.75 }],
  notices: [],
});

test("a decoded payload renders the column heat table and the published cross-check", () => {
  const html = renderToStaticMarkup(<AtlasDashboard payload={decodedPayload()} />);
  assert.match(html, /逐列热图/);
  assert.match(html, /残差 RMSE 0\.030/);
  assert.match(html, /发布值/);
  assert.match(html, /偏差/);
  assert.match(html, /\+0\.05/);
  assert.match(html, /rgba\(13, 105, 74/);
  assert.match(html, /在格内显示数值/);
});

test("a published-only payload keeps the column table hidden", () => {
  const html = renderToStaticMarkup(<AtlasDashboard payload={{ ...payload(), methodology: { ...payload().methodology, valueSource: "published_only" }, targets: [{ ...payload().targets[0], score: 0.8, derived: false, values: { a: null }, publishedScore: 0.8 }] }} />);
  assert.doesNotMatch(html, /逐列热图/);
  assert.match(html, /数值未归档|参考产品已发布值/);
});

test("a malformed available body is not treated as data", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = (async () => Response.json({ status: "available", appId: "mjff" })) as typeof fetch;
    const load = await loadAtlasData("mjff", new AbortController().signal);
    assert.equal(load.status, "unavailable");
  } finally { globalThis.fetch = original; }
});
