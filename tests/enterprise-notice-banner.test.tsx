import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { EnterpriseNoticeBanner } from "../src/components/runtime/enterprise-notice-banner";
import { readEnterpriseNotices } from "../src/lib/runtime/enterprise-notices";

const OFF = readEnterpriseNotices({});
const UPLOAD = readEnterpriseNotices({ ENTERPRISE_UPLOAD_NOTICE: "Uploads are reviewed by the tenant admin." });
const WARNING = readEnterpriseNotices({
  ENTERPRISE_UPLOAD_NOTICE: "Do not upload patient identifiers.",
  ENTERPRISE_UPLOAD_NOTICE_MODE: "warning",
});
const BOTH = readEnterpriseNotices({
  ENTERPRISE_UPLOAD_NOTICE: "Upload policy A",
  ENTERPRISE_ONBOARDING_NOTICE: "Welcome to the Acme workspace.",
  ENTERPRISE_SIGNAL_SOURCE: "clickhouse-eu",
});
const SIGNAL_ONLY = readEnterpriseNotices({ ENTERPRISE_SIGNAL_SOURCE: "documentdb" });

test("with nothing configured the banner renders nothing at all", () => {
  assert.equal(renderToStaticMarkup(<EnterpriseNoticeBanner config={OFF} />), "");
});

test("without an injected config the server renders nothing (no env inlining)", () => {
  assert.equal(renderToStaticMarkup(<EnterpriseNoticeBanner />), "");
});

test("an upload notice renders its label, message and dismiss control", () => {
  const html = renderToStaticMarkup(<EnterpriseNoticeBanner config={UPLOAD} locale="zh" />);
  assert.ok(html.includes('data-enterprise-notice="upload"'));
  assert.ok(html.includes('data-enterprise-notice-mode="info"'));
  assert.ok(html.includes("企业上传提示"));
  assert.ok(html.includes("Uploads are reviewed by the tenant admin."));
  assert.ok(html.includes('role="status"'));
  assert.ok(html.includes("关闭企业提示"));
  assert.ok(html.includes("bg-muted"));
});

test("warning mode uses the destructive semantic token, not a new palette", () => {
  const html = renderToStaticMarkup(<EnterpriseNoticeBanner config={WARNING} locale="zh" />);
  assert.ok(html.includes('data-enterprise-notice-mode="warning"'));
  assert.ok(html.includes("bg-destructive/10"));
  assert.ok(html.includes("Do not upload patient identifiers."));
});

test("both notices render independently and the signal source is an attribution line", () => {
  const html = renderToStaticMarkup(<EnterpriseNoticeBanner config={BOTH} locale="zh" />);
  assert.ok(html.includes('data-enterprise-notice="upload"'));
  assert.ok(html.includes('data-enterprise-notice="onboarding"'));
  assert.ok(html.includes("企业开通提示"));
  assert.ok(html.includes("Welcome to the Acme workspace."));
  assert.ok(html.includes('data-enterprise-signal-source="true"'));
  assert.ok(html.includes("信号来源：clickhouse-eu"));
});

test("a signal source alone does not fabricate a notice banner", () => {
  const html = renderToStaticMarkup(<EnterpriseNoticeBanner config={SIGNAL_ONLY} locale="zh" />);
  assert.ok(!html.includes('data-enterprise-notice="'));
  assert.ok(html.includes("信号来源：documentdb"));
});

test("English copy follows the locale prop", () => {
  const html = renderToStaticMarkup(<EnterpriseNoticeBanner config={BOTH} locale="en" />);
  assert.ok(html.includes("Enterprise upload notice"));
  assert.ok(html.includes("Enterprise onboarding notice"));
  assert.ok(html.includes("Signal source: clickhouse-eu"));
  assert.ok(html.includes("Dismiss enterprise notice"));
});
