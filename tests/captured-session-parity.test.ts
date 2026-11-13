import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AIRWAY_CAPTURED_SESSION,
  AIRWAY_CAPTURED_SIDEBAR,
  getCapturedSession,
  getCapturedSidebar,
} from "@/lib/biomni/captured-sessions";

/**
 * task-10 parity guard: the captured replay must feed the SAME generic
 * thought/tool/plan renderer as normal conversations (a1Events/thinking +
 * persisted traceEvents), never a fixture-only rendering shortcut, and every
 * row must stay traceable to the 2026-11-09 capture.
 */

const ID = "captured-airway-20261109";

test("captured registry resolves only the captured replay id", () => {
  assert.equal(getCapturedSession(ID)?.conversationId, ID);
  assert.equal(getCapturedSession("not-a-captured-session"), undefined);
  assert.equal(getCapturedSidebar(ID)?.tasks.length, 7);
  assert.equal(getCapturedSidebar("not-a-captured-session"), undefined);
});

test("captured transcript carries the real messages and plan approval", () => {
  const session = AIRWAY_CAPTURED_SESSION;
  assert.equal(session.messages.length, 5);
  assert.deepEqual(session.messages.map((message) => message.role), ["user", "assistant", "assistant", "user", "assistant"]);
  assert.equal(new Set(session.messages.map((message) => message.id)).size, 5);
  const planMessage = session.messages[2];
  const planCard = (planMessage.cards ?? []).find((card) => card.kind === "plan-approval") as
    | { title: string; status: string; bodyMarkdown: string; steps?: Array<{ label: string; state?: string }> }
    | undefined;
  assert.ok(planCard, "captured plan-approval card is missing");
  assert.equal(planCard.status, "approved");
  assert.equal(planCard.title, "Airway RNA-seq: DESeq2 treated vs control analysis plan");
  assert.ok(planCard.bodyMarkdown.includes("Bulk RNA-seq Analysis Plan: Airway Treated vs Control (DESeq2)"));
  assert.equal(planCard.steps?.length, 7);
  assert.ok(planCard.steps?.every((step) => step.state === "done"));
  assert.equal(session.messages[3].content, "Approved. Please start from this plan.");
});

test("captured turns use real generic trace events (no fixture-only steps)", () => {
  const session = AIRWAY_CAPTURED_SESSION;
  const pre = session.messages[1];
  const run = session.messages[4];
  const eventTypes = (message: typeof pre) =>
    (message.a1Events as Array<{ type: string }> | undefined)?.map((event) => event.type) ?? [];

  assert.equal(pre.thinking?.length, 9);
  assert.equal(pre.a1Events?.length, 37);
  assert.equal(run.thinking?.length, 28);
  assert.equal(run.a1Events?.length, 130);

  const preTypes = eventTypes(pre);
  const runTypes = eventTypes(run);
  assert.equal(preTypes.filter((type) => type === "tool_call").length, 14);
  assert.equal(preTypes.filter((type) => type === "tool_result").length, 14);
  assert.ok(preTypes.includes("plan"));
  assert.equal(runTypes.filter((type) => type === "tool_call").length, 50);
  assert.equal(runTypes.filter((type) => type === "tool_result").length, 50);
  assert.equal(runTypes.filter((type) => type === "thinking").length, 28);
  assert.ok(runTypes.includes("plan_approved"));
  assert.ok(runTypes.includes("citation_sources"));

  const calls = (run.a1Events as Array<{ type: string; id?: string; name?: string; text?: string }>).filter((event) => event.type === "tool_call");
  const results = (run.a1Events as Array<{ type: string; id?: string; name?: string; text?: string }>).filter((event) => event.type === "tool_result");
  assert.ok(calls.every((call) => typeof call.id === "string" && call.id.length > 0));
  const callIds = new Set(calls.map((call) => call.id));
  assert.ok(results.every((result) => result.id && callIds.has(result.id)), "tool results must match a real tool call id");
  assert.ok(calls.some((call) => call.name === "NotebookEdit"));
  assert.ok(calls.some((call) => call.name === "LiteratureSearch"));
});

test("captured sidebar and result metadata match the capture", () => {
  const session = AIRWAY_CAPTURED_SESSION;
  const sidebar = AIRWAY_CAPTURED_SIDEBAR;
  assert.equal(sidebar.projectName, "Quick Tasks");
  assert.equal(sidebar.tasks.length, 7);
  const active = sidebar.tasks.filter((task) => !task.done);
  assert.equal(active.length, 1);
  assert.equal(active[0].title, "Bulk RNA-seq Analysis Plan");
  assert.equal(active[0].conversationId, ID);
  assert.deepEqual(
    sidebar.tasks.map((task) => task.title).sort(),
    [
      "Analyze gene expression data",
      "Bulk RNA-seq Analysis Plan",
      "Explore a GEO dataset",
      "REA tooluniverse dump",
      "What can Biomni help me with?",
      "Test Message Acknowledgment",
      "test create",
    ].sort(),
  );
  assert.deepEqual(sidebar.files.map((file) => file.name), ["airway_metadata.csv", "airway_rawcounts.csv"]);

  assert.equal(session.todo?.length, 7);
  assert.ok(session.todo?.every((step) => step.state === "done"));
  const files = session.results?.files ?? [];
  assert.equal(files.length, 43);
  const groups = files.reduce<Record<string, number>>((acc, file) => {
    const key = file.group ?? "(root)";
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});
  assert.deepEqual(groups, { "(root)": 1, airway_rnaseq: 40, execution_trace: 2 });
  assert.ok(files.every((file) => file.available === false));
  assert.ok(files.every((file) => file.relPath.startsWith("captured-session/")));
  assert.ok(files.some((file) => file.name === "report_airway_rnaseq.pdf" && file.mime === "application/pdf"));
});

test("captured answer fixture fields are renderer-compatible", () => {
  const session = AIRWAY_CAPTURED_SESSION;
  const final = session.messages[4];
  const cards = (final.cards ?? []) as Array<{ kind: string; count?: number; questions?: string[]; text?: string; seconds?: number }>;
  const sources = cards.find((card) => card.kind === "sources");
  const followups = cards.find((card) => card.kind === "followups");
  const footer = cards.find((card) => card.kind === "capability-footer");
  const traces = cards.find((card) => card.kind === "traces");
  assert.equal(sources?.count, 2);
  assert.equal(followups?.questions?.length, 4);
  assert.ok(footer?.text?.includes("Curious what BioAgent can do?"));
  assert.equal(traces?.seconds, 7);
  assert.ok(final.content.includes("823 significant genes"));
});