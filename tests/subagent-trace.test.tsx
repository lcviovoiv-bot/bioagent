import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { LocaleProvider } from "../src/lib/i18n";
import {
  TraceDisplayProvider,
  TraceTimeline,
  type TraceEvent,
} from "../src/components/workbench/biomni/trace-timeline";
import { normalizeTraceMessage } from "../src/components/workbench/biomni/task/TaskTrace";
import type { SubagentTraceView } from "../src/lib/agent/subagent";

/**
 * B6-1: SHOW_SUBAGENT_TRACE expands a delegated child into its own nested trace.
 *
 * These are the two levels the task page needs to prove: the parent timeline
 * contains a subagent row, and that row's body contains the child's stored
 * steps. The fake data below has the same shape as `SubagentTask` + the
 * `trace` array served by /api/agent-runs/[id]/subagents and
 * /api/subagents/[id].
 */

const SUBAGENT: SubagentTraceView = {
  id: "sub-1",
  parentRunId: "run-1",
  seq: 0,
  name: "citation-check",
  role: "reviewer",
  status: "done",
  prompt: "Verify the three cited papers and report mismatches.",
  resultText: "All three citations match; one year is off by one.",
  depth: 1,
  steps: [
    { kind: "status", text: "queued", at: "2026-11-10T02:00:00.000Z" },
    { kind: "thinking", text: "Load the reference list first.", at: "2026-11-10T02:00:01.000Z" },
    { kind: "tool", text: 'search_pubmed({ query: "FDR" })', at: "2026-11-10T02:00:02.000Z" },
    { kind: "result", text: "3 records returned", at: "2026-11-10T02:00:03.000Z" },
    { kind: "error", text: "Year mismatch on PMID 123", at: "2026-11-10T02:00:04.000Z" },
  ],
};

const EVENTS: TraceEvent[] = [
  { kind: "thinking", round: 0, text: "Delegate the citation check." },
  { kind: "subagent", round: 0, subagent: SUBAGENT },
  { kind: "answer", round: 1, text: "Review complete." },
];

function subagentCard(html: string): string {
  const card = /<details[^>]*data-trace-step="subagent"[\s\S]*?<\/details>/.exec(html)?.[0];
  assert.ok(card, "the subagent row should be a foldable trace card");
  return card;
}

test("SHOW_SUBAGENT_TRACE off keeps the single compact subagent record", () => {
  const html = renderToStaticMarkup(<TraceTimeline events={EVENTS} />);
  assert.equal((html.match(/data-trace-step="subagent"/g) ?? []).length, 1);
  assert.equal((html.match(/data-subagent-nested="false"/g) ?? []).length, 1);
  assert.equal((html.match(/data-subagent-step=/g) ?? []).length, 0);
  assert.ok(html.includes("citation-check"), "the child name stays readable");
  assert.ok(!html.includes("Load the reference list first."), "nested steps stay hidden");
});

test("SHOW_SUBAGENT_TRACE on renders the child's nested steps inside the row", () => {
  const html = renderToStaticMarkup(<TraceTimeline events={EVENTS} showSubagentTrace />);
  const card = subagentCard(html);
  assert.ok(card.includes('data-subagent-nested="true"'));
  assert.equal((card.match(/data-subagent-step=/g) ?? []).length, 5);
  for (const kind of ["status", "thinking", "tool", "result", "error"]) {
    assert.ok(card.includes(`data-subagent-step="${kind}"`), `nested ${kind} step`);
  }
  assert.ok(card.includes("Load the reference list first."));
  assert.ok(card.includes("search_pubmed"));
  assert.ok(card.includes("3 records returned"));
  assert.ok(card.includes("Year mismatch on PMID 123"));
  // The row is folded until the reader opens it, like every other trace step.
  assert.equal(/<details[^>]*\sopen(?:=|\s|>)/.test(card), false);
});

test("the summary keeps the real child identity, status and round", () => {
  const router = {} as NonNullable<React.ContextType<typeof AppRouterContext>>;
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <LocaleProvider initialLocale="en"><TraceTimeline events={EVENTS} showSubagentTrace /></LocaleProvider>
    </AppRouterContext.Provider>,
  );
  const card = subagentCard(html);
  assert.ok(card.includes("citation-check"));
  assert.ok(card.includes("reviewer"));
  assert.ok(card.includes("Done"));
  assert.ok(card.includes("Round 1"));
  assert.ok(card.includes("Prompt"));
  assert.ok(card.includes("All three citations match"));
});

test("an inherited TraceDisplayProvider enables the same nested body", () => {
  const html = renderToStaticMarkup(
    <TraceDisplayProvider showSubagentTrace>
      <TraceTimeline events={EVENTS} />
    </TraceDisplayProvider>,
  );
  assert.equal((html.match(/data-subagent-nested="true"/g) ?? []).length, 1);
  assert.ok(html.includes("Load the reference list first."));
});

test("the trace normalizer maps a stored subagent event and keeps child rows", () => {
  const events = normalizeTraceMessage(
    {
      id: "message-1",
      role: "assistant",
      content: "",
      traceEvents: [
        {
          type: "subagent",
          round: 2,
          id: "sub-1",
          parentRunId: "run-1",
          name: "citation-check",
          role: "reviewer",
          status: "done",
          prompt: SUBAGENT.prompt,
          resultText: SUBAGENT.resultText,
          trace: SUBAGENT.steps,
        },
        { type: "answer", round: 2, text: "Review complete." },
      ],
    },
    "trace",
  );
  assert.equal(events.length, 2);
  const subagent = events[0];
  assert.equal(subagent.kind, "subagent");
  if (subagent.kind !== "subagent") return;
  assert.equal(subagent.subagent.name, "citation-check");
  assert.equal(subagent.subagent.steps.length, 5);

  const html = renderToStaticMarkup(<TraceTimeline events={events} showSubagentTrace />);
  assert.equal((html.match(/data-subagent-step=/g) ?? []).length, 5);
  assert.ok(html.includes("Load the reference list first."));
});

test("a malformed subagent event falls back to one step instead of a fake trace", () => {
  const events = normalizeTraceMessage(
    {
      id: "message-2",
      role: "assistant",
      content: "",
      traceEvents: [{ type: "subagent", round: 0 }],
    },
    "trace",
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, "step");
  if (events[0].kind === "step") assert.equal(events[0].label, "subagent");
  const html = renderToStaticMarkup(<TraceTimeline events={events} showSubagentTrace />);
  assert.ok(!html.includes('data-subagent-nested="true"'));
});
