import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  a1EventLabel,
  groupA1Events,
  normalizeA1Events,
  planTraceSummary,
} from "../src/lib/agent/biomni/a1-event-groups";
import type { A1StreamEvent } from "../src/lib/agent/stream-client";

const WORKBENCH_ROOT = new URL("../src/components/workbench/biomni/", import.meta.url);
const WORKBENCH_FILE = new URL("BiomniWorkbench.tsx", WORKBENCH_ROOT);
const WORKBENCH_TASK_DIR = new URL("task/", WORKBENCH_ROOT);
/** B1-0: the workbench is split into task/*.tsx; guards read the whole tree. */
function workbenchSource(): string {
  const taskFiles = readdirSync(fileURLToPath(WORKBENCH_TASK_DIR))
    .filter((name) => name.endsWith(".tsx"))
    .sort();
  return [
    readFileSync(WORKBENCH_FILE, "utf8"),
    ...taskFiles.map((name) => readFileSync(new URL(name, WORKBENCH_TASK_DIR), "utf8")),
  ].join("\n");
}

describe("A1 event grouping", () => {
  it("groups token thinking deltas into one block per round", () => {
    const events: A1StreamEvent[] = [
      { type: "thinking", round: 0, text: "We " },
      { type: "thinking", round: 0, text: "need " },
      { type: "thinking", round: 0, text: "42" },
      { type: "thinking", round: 1, text: "Verify " },
      { type: "thinking", round: 1, text: "it" },
    ];
    assert.deepEqual(groupA1Events(events), [
      { kind: "thinking", round: 0, text: "We need 42" },
      { kind: "thinking", round: 1, text: "Verify it" },
    ]);
  });

  it("renders execute, observation and solution as separate blocks", () => {
    const events: A1StreamEvent[] = [
      { type: "thinking", round: 0, text: "plan" },
      { type: "execute", round: 0, code: "print(42)" },
      { type: "observation", round: 0, text: "42\n" },
      { type: "solution", round: 0, text: "The answer is 42." },
    ];
    assert.deepEqual(groupA1Events(events), [
      { kind: "thinking", round: 0, text: "plan" },
      { kind: "block", round: 0, label: "执行代码", text: "print(42)" },
      { kind: "block", round: 0, label: "观测结果", text: "42\n" },
      { kind: "block", round: 0, label: "最终答案", text: "The answer is 42." },
    ]);
  });

  it("replays compact persisted a1Events", () => {
    // Shape written by a1-turn.ts compactA1Events and replayed by /api/chat.
    const persisted: A1StreamEvent[] = [
      { type: "thinking", round: 0, text: "compute" },
      { type: "execute", round: 0, code: "print(42)" },
      { type: "observation", round: 0, text: "42" },
      { type: "solution", round: 1, text: "42" },
    ];
    const groups = groupA1Events(persisted);
    assert.equal(groups.length, 4);
    assert.deepEqual(groups.map((group) => group.round), [0, 0, 0, 1]);
    assert.deepEqual(
      groups.map((group) => (group.kind === "thinking" ? "思考" : group.label)),
      ["思考", "执行代码", "观测结果", "最终答案"],
    );
  });

  it("treats empty or absent a1Events as an empty timeline", () => {
    assert.deepEqual(groupA1Events([]), []);
    assert.deepEqual(groupA1Events(undefined), []);
    assert.deepEqual(groupA1Events(null), []);

    assert.equal(normalizeA1Events(undefined), undefined);
    assert.equal(normalizeA1Events(null), undefined);
    assert.equal(normalizeA1Events({ type: "thinking" }), undefined);
    assert.deepEqual(normalizeA1Events([]), []);
    // The exact replay path: persisted message without a1Events.
    assert.deepEqual(groupA1Events(normalizeA1Events(undefined)), []);
  });

  it("keeps parse_error as a destructive-labelled block", () => {
    const groups = groupA1Events([
      { type: "parse_error", round: 2, text: "expected JSON" },
    ]);
    assert.deepEqual(groups, [
      { kind: "block", round: 2, label: "解析失败", text: "expected JSON" },
    ]);
  });
});

describe("Plan/trace card summary", () => {
  it("derives rounds, steps, labels and the thinking preview", () => {
    const summary = planTraceSummary([
      { type: "thinking", round: 0, text: "先核对样本顺序" },
      { type: "execute", round: 0, code: "print(1)" },
      { type: "observation", round: 0, text: "1" },
      { type: "thinking", round: 1, text: "再检查 top hit" },
      { type: "solution", round: 1, text: "done" },
    ]);
    assert.equal(summary.rounds, 2);
    assert.equal(summary.steps, 5);
    assert.deepEqual(summary.labels, ["执行代码", "观测结果", "最终答案"]);
    assert.equal(summary.thinking, "先核对样本顺序");
    // Empty timelines never invent a card.
    assert.deepEqual(planTraceSummary(undefined), { rounds: 0, steps: 0, labels: [], thinking: "" });
  });
});

describe("A1 step labels", () => {
  it("maps every strict A1 event type to its Chinese label", () => {
    assert.equal(a1EventLabel("thinking"), "思考");
    assert.equal(a1EventLabel("execute"), "执行代码");
    assert.equal(a1EventLabel("observation"), "观测结果");
    assert.equal(a1EventLabel("solution"), "最终答案");
    assert.equal(a1EventLabel("parse_error"), "解析失败");
  });
});

describe("A1 executor layout contract", () => {
  it("keeps the two-column chat/executor split wired into the workbench", () => {
    const source = workbenchSource();
    assert.match(source, /function BiomniExecutorPanel/);
    assert.match(source, /lg:grid-cols-2/);
    assert.match(source, /BioAgent 执行器/);
    // Live events feed the active turn; the turn picked from its plan card is
    // replayed from its persisted a1Events.
    assert.match(source, /liveEvents=\{liveA1Events\}/);
    assert.match(source, /persisted=\{executorMessage\}/);
    assert.match(source, /normalizeA1Events\(m\.a1Events\)/);
  });

  it("opens the persisted trace inside the executor column", () => {
    const source = workbenchSource();
    // The executor column exists to show the trace: a folded summary leaves it blank.
    assert.match(source, /<TraceTimeline/);
    assert.match(source, /events=\{normalizeTraceMessage\(\{/);
    assert.doesNotMatch(source, /A1EventLog/);
  });

  it("keeps the executor split opt-in behind the plan/trace card", () => {
    const source = workbenchSource();
    // Default is the single-column Biomni Lab layout.
    assert.match(source, /const \[executorTurnId, setExecutorTurnId\] = useState<string \| null>\(null\)/);
    assert.match(source, /executorMessage && "lg:grid/);
    // The card is a real button and reports its split state.
    assert.match(source, /aria-expanded=\{open\}/);
    assert.match(source, /aria-controls=\{open \? "bioagent-executor" : undefined\}/);
    assert.match(source, /id="bioagent-executor"/);
    // Close control returns to the single column.
    assert.match(source, /aria-label="关闭执行器"/);
    assert.match(source, /onClose=\{\(\) => setExecutorTurnId\(null\)\}/);
    // The toggle names its own state, so the collapsed split is never a dead end.
    assert.match(source, /\{executorOpen \? "折叠执行器" : "在右侧打开执行器"\}/);
    // The inline fold is ChatTraceSteps over the same normalized events; the
    // full TraceTimeline belongs to the executor column (asserted above).
    assert.match(source, /<ChatTraceSteps\s+events=\{traceEvents\}/);
  });

  it("keeps the composer toolbar on one line at 390px", () => {
    const shell = readFileSync(
      new URL("../src/components/workbench/biomni/shell.tsx", import.meta.url),
      "utf8",
    );
    // The auto label must not shrink into two stacked characters, and the help
    // icon must not slide under the model picker on a 390px composer.
    assert.match(shell, /shrink-0 whitespace-nowrap text-sm text-muted-foreground/);
    assert.match(shell, /h-4 w-4 shrink-0 cursor-pointer/);
    // One toolbar row even when the left group (add / auto / help) is long:
    // the left group may shrink but never wraps, the right group stays whole.
    assert.match(shell, /data-testid="composer-stack-region"/);
    assert.match(shell, /className="flex items-center justify-between gap-2"/);
    assert.match(shell, /className="flex min-w-0 items-center gap-1\.5 sm:gap-2"/);
    assert.match(shell, /className="flex shrink-0 items-center gap-1\.5 sm:gap-2"/);
  });

  it("keeps the chat task page on the mobile drawer shell", () => {
    const page = readFileSync(
      new URL("../src/app/workbench/t/[id]/page.tsx", import.meta.url),
      "utf8",
    );
    // Without the drawer shell a 360px sidebar leaves a 30px strip at 390px.
    assert.match(page, /compactSidebarOnMobile/);
  });
});
