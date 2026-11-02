import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RunTimeline } from "../src/components/workbench/RunTimeline";
import type { RunTimelineEvent } from "../src/lib/agent/run-event-client";

function render(events: RunTimelineEvent[]) {
  return renderToStaticMarkup(React.createElement(RunTimeline, { runId: "run", source: { events, state: "streaming", error: null } }));
}
const decision = { decision: "selected", source: "reference_registry", resourceId: "star", version: "v1", manifestSha256: "a".repeat(64) };
const event = (payload: unknown): RunTimelineEvent => ({ seq: 1, type: "resource_decision_v2", payload });

describe("resource decisions in run timeline", () => {
  it("renders every decision and its identity alongside ordinary events", () => {
    const html = render([event({ schema: 2, decisions: [decision, { ...decision, decision: "rejected", resourceId: "other", version: "v2", manifestSha256: "b".repeat(64) }] }), { seq: 2, type: "progress", payload: { message: "Working" } }]);
    for (const value of ["selected", "rejected", "reference_registry", "star", "other", "v1", "v2", "a".repeat(64), "b".repeat(64), "Working"]) assert.ok(html.includes(value), value);
  });
  it("handles malformed payloads without rendering untrusted objects", () => {
    for (const payload of [null, [], { schema: 2, decisions: "bad" }, { schema: 1, decisions: [decision] }, { schema: 2, decisions: [{ ...decision, resourceId: {} }] }, { schema: 2, decisions: Array(33).fill(decision) }]) {
      const html = render([event(payload)]);
      assert.ok(html.includes("资源决策数据无效或不完整"));
      assert.ok(!html.includes("[object Object]"));
    }
    const html = render([event({ schema: 2, decisions: [decision, null] })]);
    assert.ok(html.includes("star"));
    assert.ok(html.includes("资源决策数据无效或不完整"));
  });
});
