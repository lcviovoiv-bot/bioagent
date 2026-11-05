import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  a1EventLabel,
  groupA1Events,
  normalizeA1Events,
} from "../src/lib/agent/biomni/a1-event-groups";
import type { A1StreamEvent } from "../src/lib/agent/stream-client";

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
    const source = readFileSync(
      new URL("../src/components/workbench/biomni/BiomniWorkbench.tsx", import.meta.url),
      "utf8",
    );
    assert.match(source, /function BiomniExecutorPanel/);
    assert.match(source, /lg:grid-cols-2/);
    assert.match(source, /A1 思考与执行/);
    // Live events feed the active turn; persisted a1Events replay afterwards.
    assert.match(source, /liveEvents=\{liveA1Events\}/);
    assert.match(source, /persisted=\{latestA1Trace\}/);
    assert.match(source, /normalizeA1Events\(m\.a1Events\)/);
  });

  it("opens the persisted trace inside the executor column", () => {
    const source = readFileSync(
      new URL("../src/components/workbench/biomni/BiomniWorkbench.tsx", import.meta.url),
      "utf8",
    );
    // The executor column exists to show the trace: a folded summary leaves it blank.
    assert.match(source, /<A1EventLog events=\{events\} live=\{live\} defaultOpen \/>/);
    assert.match(source, /defaultOpen\?: boolean/);
    // The transcript must not render the A1 timeline (no duplicate trace).
    const row = source.slice(source.indexOf("function MessageRow"));
    assert.doesNotMatch(row, /<A1EventLog/);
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
