import { test } from "node:test";
import assert from "node:assert/strict";

import {
  assertEvalProtocolFrozen,
  assertHeldOutIsolated,
  assertLedgerSingleWriter,
  assertToolDecisionComplete,
  assertNegativeResultsPreserved,
  assertScientificEvalValid,
  type EvalProtocol,
  type ToolEvaluation,
} from "@/lib/ops/biomni/scientific-eval-ledger";

/* ------------------------------------------------------------------ *
 * 构造器
 * ------------------------------------------------------------------ */

function fullProtocol(): EvalProtocol {
  return {
    acceptanceCriteriaFrozen: true,
    dataSplitFrozen: true,
    paramGridFrozen: true,
    confoundersListed: true,
    costFrozen: true,
    stoppingConditionFrozen: true,
  };
}

function goodEval(id: string): ToolEvaluation {
  return { id, verdict: "validated", hasNegativeRecord: true, hasCostRecord: true };
}

/* ------------------------------------------------------------------ *
 * 1. 评测协议冻结
 * ------------------------------------------------------------------ */

test("六项全部冻结 → 通过", () => {
  assert.equal(assertEvalProtocolFrozen(fullProtocol()).ok, true);
});

test("缺任一冻结项 → 拒绝", () => {
  for (const key of [
    "acceptanceCriteriaFrozen",
    "dataSplitFrozen",
    "paramGridFrozen",
    "confoundersListed",
    "costFrozen",
    "stoppingConditionFrozen",
  ] as const) {
    const r = assertEvalProtocolFrozen({ ...fullProtocol(), [key]: false });
    assert.equal(r.ok, false, `缺 ${key} 应拒绝`);
  }
});

/* ------------------------------------------------------------------ *
 * 2. 开发与 held-out 隔离
 * ------------------------------------------------------------------ */

test("两集无交集 → 通过", () => {
  assert.equal(
    assertHeldOutIsolated(new Set(["a", "b"]), new Set(["c", "d"])).ok,
    true,
  );
});

test("成员泄漏到 held-out → 拒绝", () => {
  const r = assertHeldOutIsolated(new Set(["a", "b"]), new Set(["b", "c"]));
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /b/);
});

/* ------------------------------------------------------------------ *
 * 3. 主控唯一写 ledger
 * ------------------------------------------------------------------ */

test("主控写 ledger → 通过", () => {
  assert.equal(assertLedgerSingleWriter("main-controller").ok, true);
});

test("非主控写 ledger → 拒绝", () => {
  const r = assertLedgerSingleWriter("dev-agent");
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /dev-agent/);
});

/* ------------------------------------------------------------------ *
 * 4. 逐工具决策完整
 * ------------------------------------------------------------------ */

test("声明工具全部有结论 → 通过", () => {
  assert.equal(
    assertToolDecisionComplete(
      [goodEval("t1"), goodEval("t2")],
      ["t1", "t2"],
    ).ok,
    true,
  );
});

test("漏判某个声明工具 → 拒绝", () => {
  const r = assertToolDecisionComplete([goodEval("t1")], ["t1", "t2"]);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /t2/);
});

/* ------------------------------------------------------------------ *
 * 5. 失败与否定结果、成本留证
 * ------------------------------------------------------------------ */

test("全部记录失败与成本 → 通过", () => {
  assert.equal(
    assertNegativeResultsPreserved([goodEval("t1"), goodEval("t2")]).ok,
    true,
  );
});

test("某工具未记录失败/否定结果 → 拒绝", () => {
  const evals = [goodEval("t1"), { ...goodEval("t2"), hasNegativeRecord: false }];
  const r = assertNegativeResultsPreserved(evals);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /t2/);
});

test("某工具未记录成本 → 拒绝", () => {
  const evals = [goodEval("t1"), { ...goodEval("t2"), hasCostRecord: false }];
  const r = assertNegativeResultsPreserved(evals);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /t2/);
});

/* ------------------------------------------------------------------ *
 * 6. 综合门禁
 * ------------------------------------------------------------------ */

function validInput() {
  return {
    protocol: fullProtocol(),
    dev: new Set(["a", "b"]),
    heldOut: new Set(["c", "d"]),
    ledgerWriterId: "main-controller",
    evaluations: [goodEval("t1"), goodEval("t2")],
    declaredToolIds: ["t1", "t2"],
  };
}

test("全绿评测 → 综合门禁通过", () => {
  assert.equal(assertScientificEvalValid(validInput()).ok, true);
});

test("协议未冻结 → 综合门禁失败", () => {
  const input = validInput();
  input.protocol = { ...fullProtocol(), acceptanceCriteriaFrozen: false };
  assert.equal(assertScientificEvalValid(input).ok, false);
});

test("held-out 泄漏 → 综合门禁失败", () => {
  const input = validInput();
  input.heldOut = new Set(["b", "c"]);
  assert.equal(assertScientificEvalValid(input).ok, false);
});
