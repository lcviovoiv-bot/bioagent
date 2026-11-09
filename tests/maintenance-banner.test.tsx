import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { MaintenanceBanner } from "../src/components/runtime/maintenance-banner";
import { maintenanceBannerCopy, maintenanceDismissKey } from "../src/lib/runtime/maintenance-view";
import type { MaintenanceConfig } from "../src/lib/runtime/maintenance";

const OFF: MaintenanceConfig = { enabled: false, message: null, endTime: null };
const ON: MaintenanceConfig = {
  enabled: true,
  message: "数据库升级，写操作暂停。",
  endTime: "2026-11-10T02:00:00.000Z",
};

test("a disabled notice renders nothing at all", () => {
  assert.equal(renderToStaticMarkup(<MaintenanceBanner config={OFF} />), "");
});

test("an enabled notice renders the operator message and the end time", () => {
  const html = renderToStaticMarkup(<MaintenanceBanner config={ON} />);
  assert.ok(html.includes('data-maintenance-banner="true"'));
  assert.ok(html.includes('role="status"'));
  assert.ok(html.includes("维护中"));
  assert.ok(html.includes("数据库升级，写操作暂停。"));
  assert.ok(html.includes("预计恢复：2026-11-10T02:00:00.000Z"));
});

test("a notice without a message falls back instead of rendering an empty bar", () => {
  const html = renderToStaticMarkup(<MaintenanceBanner config={{ ...ON, message: null }} />);
  assert.ok(html.includes("部分功能暂时不可用，请稍后再试。"));
  assert.ok(html.includes("预计恢复：2026-11-10T02:00:00.000Z"));
});

test("copy follows the page locale", () => {
  assert.deepEqual(maintenanceBannerCopy({ message: null, endTime: null }, "en"), {
    label: "Maintenance",
    message: "Some features are temporarily unavailable. Please try again later.",
    eta: null,
  });
  assert.equal(maintenanceBannerCopy({ message: "x", endTime: null }, "en").eta, null);
});

test("the dismissal key changes with the notice, so a new one shows again", () => {
  const key = maintenanceDismissKey(ON);
  assert.equal(maintenanceDismissKey({ ...ON }), key);
  assert.notEqual(maintenanceDismissKey({ ...ON, endTime: null }), key);
  assert.notEqual(maintenanceDismissKey({ ...ON, message: "另一条公告" }), key);
});

test("no injected config renders nothing on the server (no env inlining, no hydration noise)", () => {
  assert.equal(renderToStaticMarkup(<MaintenanceBanner />), "");
});
