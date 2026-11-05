import { afterEach, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { biomniTaskStatusDetail, biomniTaskStatusLabel, type BiomniTaskCard } from "../src/lib/plan/status";
import { streamZhisheng } from "../src/lib/agent/stream-client";
import { biomniTaskCardFromCards, BiomniTaskCardView } from "../src/components/workbench/biomni/BiomniWorkbench";
import { planSelectedBySearch, runSelectedBySearch } from "../src/components/workbench/ResearchRunPane";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

it("forwards planMode and a stable clientTurnId in the current chat turn body", async () => {
  let sent: Record<string, unknown> | undefined;
  globalThis.fetch = (async (_url, init) => {
    sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response("event: done\ndata: {\"conversationId\":\"conversation-1\"}\n\n", {
      headers: { "Content-Type": "text/event-stream" },
    });
  }) as typeof fetch;

  await new Promise<void>((resolve, reject) => {
    streamZhisheng({ query: "Plan this analysis", planMode: true, clientTurnId: "turn-uuid-1" }, {
      onDone: () => resolve(),
      onError: reject,
    });
  });
  assert.equal(sent?.planMode, true);
  assert.equal(sent?.clientTurnId, "turn-uuid-1");
});

it("renders blocked task status without implying that execution started", () => {
  const task: BiomniTaskCard = {
    id: "conversation-1", conversationId: "conversation-1", planId: "plan-1",
    status: "blocked", reason: "a1_adapter_unconfigured", budgetFen: 500, steps: ["QC", "differential expression"],
  };
  assert.equal(biomniTaskStatusLabel(task.status), "未能启动");
  const detail = biomniTaskStatusDetail(task);
  assert.equal(detail, "启动受阻：a1_adapter_unconfigured");
  assert.doesNotMatch(detail, /运行中|已完成|执行成功|任务已启动/);
  assert.equal(biomniTaskStatusDetail({ status: "needs_review" }), "任务等待计划检查，尚未开始运行。");
});

it("parses and renders a real server task card with blocked state, reason and run link", () => {
  const task = biomniTaskCardFromCards([{ kind: "plan", plan: { id: "plan-1" } }, {
    kind: "task",
    task: {
      id: "conversation-1", conversationId: "conversation-1", planId: "plan-1", runId: "run-1",
      status: "blocked", reason: "runtime_not_configured", budgetFen: 500, steps: ["Read data", "Run quality checks"],
    },
  }]);
  assert.ok(task);
  const html = renderToStaticMarkup(React.createElement(BiomniTaskCardView, { task }));
  assert.match(html, /研究任务/);
  assert.match(html, /未能启动/);
  assert.match(html, /启动受阻：runtime_not_configured/);
  assert.match(html, /预算上限 ¥5\.00/);
  assert.match(html, /Run quality checks/);
  assert.match(html, /运行 ID：run-1/);
  assert.match(html, /href="\/workbench\/research\?runId=run-1"/);
  assert.doesNotMatch(html, /运行中|已完成|执行成功/);
});

it("selects a linked run only when the requested run exists in the authorized list", () => {
  const runs = [
    { id: "run-first", planId: "plan-a", status: "queued" },
    { id: "run-linked", planId: "plan-b", status: "running" },
  ];
  assert.equal(runSelectedBySearch(runs, "?runId=run-linked")?.id, "run-linked");
  assert.equal(runSelectedBySearch(runs, "?runId=missing"), null);
  assert.equal(runSelectedBySearch(runs, ""), null);
});

it("routes a plan-only task to its existing locked plan for review and continuation", () => {
  const task: BiomniTaskCard = {
    id: "conversation-1", conversationId: "conversation-1", planId: "plan-locked",
    status: "needs_review", budgetFen: 500, steps: [],
  };
  const html = renderToStaticMarkup(React.createElement(BiomniTaskCardView, { task }));
  assert.match(html, /href="\/workbench\/research\?planId=plan-locked"/);
  assert.doesNotMatch(html, /runId=undefined/);
  const plans = [
    { id: "plan-locked", pipelineId: "biogenius-v1", status: "locked" },
    { id: "plan-draft", pipelineId: "biogenius-v1", status: "draft" },
  ];
  assert.equal(planSelectedBySearch(plans, "?planId=plan-locked"), "plan-locked");
  assert.equal(planSelectedBySearch(plans, "?planId=plan-draft"), "plan-locked", "a draft is never promoted through the review link");
});
