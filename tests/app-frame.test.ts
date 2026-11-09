import { createElement } from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { AppFrame } from "../src/components/workbench/biomni/atlas/AppFrame";
import { handleAppBridgeMessage, appBundleHref } from "../src/components/workbench/biomni/atlas/use-app-bridge";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("AppFrame renders the captured bundle iframe and the literal index breadcrumb", () => {
  const html = renderToStaticMarkup(
    createElement(AppFrame, {
      appId: "target-atlas",
      tabTitle: "Target Atlas (beta)",
      initialBreadcrumb: "index",
      onClose: () => {},
    }),
  );
  assert.match(html, /Target Atlas \(beta\)/);
  assert.match(html, />index</);
  assert.doesNotMatch(html, /Target Atlas \| Alzheimer/);
  assert.match(html, /<iframe[^>]*title="Target Atlas \(beta\)"/);
  assert.match(html, /<iframe[^>]*src="\/bioagent-apps\/atlas\/index\.html"/);
  assert.match(html, /<iframe[^>]*class="h-full w-full border-0 bg-white"/);
  assert.equal((html.match(/<iframe/g) || []).length, 1);
  assert.match(html, /<button[^>]*aria-label="关闭 Target Atlas \(beta\)"/);
  assert.match(html, /<button[^>]*aria-label="关闭应用"/);
  assert.doesNotMatch(html, /href="\/workbench"/);
});

test("AppFrame points MJFF at the mjff bundle and falls back to APP_META when the label is blank", () => {
  assert.equal(appBundleHref("mjff"), "/bioagent-apps/mjff/index.html");
  assert.equal(appBundleHref("target-atlas"), "/bioagent-apps/atlas/index.html");
  const html = renderToStaticMarkup(
    createElement(AppFrame, {
      appId: "mjff",
      tabTitle: "MJFF T2T Parkinson's Atlas",
      initialBreadcrumb: "   ",
      onClose: () => {},
    }),
  );
  assert.match(html, /src="\/bioagent-apps\/mjff\/index\.html"/);
  assert.match(html, /Parkinson&#x27;s Disease Therapeutic Target Prioritization \| Michael J\. Fox Foundation/);
});

test("the message bridge lives in one hook used by AtlasAppPage and AppFrame", () => {
  const hook = source("../src/components/workbench/biomni/atlas/use-app-bridge.ts");
  const page = source("../src/components/workbench/biomni/AtlasView.tsx");
  const frame = source("../src/components/workbench/biomni/atlas/AppFrame.tsx");
  assert.match(hook, /addEventListener\("message"/);
  assert.match(page, /useAppBridge\(appId\)/);
  assert.match(frame, /useAppBridge\(appId,/);
  assert.doesNotMatch(page, /addEventListener\("message"/);
  assert.doesNotMatch(frame, /addEventListener\("message"/);
  assert.equal((hook.match(/addEventListener\("message"/g) || []).length, 1);
});

test("the bridge acks setViewState, serves local fonts, and reports page titles", () => {
  const replies: unknown[] = [];
  const titles: string[] = [];
  const reply = (_source: MessageEventSource | null, message: unknown) => {
    replies.push(message);
  };
  handleAppBridgeMessage(
    "target-atlas",
    { type: "phylo-app-command", operation: "app.setViewState", requestId: "c1", protocolVersion: 1, frameSessionId: "s" },
    null,
    { reply },
  );
  handleAppBridgeMessage(
    "mjff",
    { type: "phylo-app-request", operation: "app.getFileUrl", requestId: "f1", payload: { path: "fonts/Inter.woff2" } },
    null,
    { reply },
  );
  handleAppBridgeMessage(
    "target-atlas",
    { type: "phylo-app-request", operation: "app.getFileUrl", requestId: "f2", payload: { path: "" } },
    null,
    { reply },
  );
  handleAppBridgeMessage(
    "target-atlas",
    { type: "app-state", pageTitle: "Target Atlas" },
    null,
    { onPageTitle: (title) => titles.push(title), reply },
  );
  handleAppBridgeMessage("target-atlas", null, null, { reply });
  assert.deepEqual(replies, [
    { type: "phylo-app-command-result", protocolVersion: 1, frameSessionId: "s", requestId: "c1", ok: true },
    {
      type: "phylo-app-response",
      requestId: "f1",
      ok: true,
      data: "/bioagent-apps/atlas/fonts/Inter.woff2",
      error: undefined,
    },
    { type: "phylo-app-response", requestId: "f2", ok: false, data: undefined, error: "missing path" },
  ]);
  assert.deepEqual(titles, ["Target Atlas"]);
});

test("app.query uses an exact sql hit, then the captured marker fallbacks", async () => {
  const replies: unknown[] = [];
  const rows = [
    { sql: "select dashboard_profile_parameter from captured", data: { dashboard: true } },
    { sql: "select exact_match from captured", data: { profile: "PSEN1" } },
  ];
  const reply = (_source: MessageEventSource | null, message: unknown) => {
    replies.push(message);
  };
  handleAppBridgeMessage(
    "target-atlas",
    { type: "phylo-app-request", operation: "app.query", requestId: "q1", payload: { sql: "select exact_match from captured" } },
    null,
    { reply, loadQuery: async () => rows },
  );
  handleAppBridgeMessage(
    "target-atlas",
    {
      type: "phylo-app-request",
      operation: "app.query",
      requestId: "q2",
      payload: { sql: "select dashboard_profile_parameter from live" },
    },
    null,
    { reply, loadQuery: async () => rows },
  );
  handleAppBridgeMessage(
    "target-atlas",
    { type: "phylo-app-request", operation: "app.query", requestId: "q3", payload: { sql: "select unknown" } },
    null,
    { reply, loadQuery: async () => rows },
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(replies, [
    { type: "phylo-app-response", requestId: "q1", ok: true, data: { profile: "PSEN1" }, error: undefined },
    { type: "phylo-app-response", requestId: "q2", ok: true, data: { dashboard: true }, error: undefined },
    { type: "phylo-app-response", requestId: "q3", ok: false, data: undefined, error: "query snapshot not captured" },
  ]);
});
