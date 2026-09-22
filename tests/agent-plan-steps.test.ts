import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { advance, passGate, recordStepArtifacts, startExecution, STEP_ID_RE, type RunState } from "../src/lib/agent/orchestrator";
import {
  criteriaFor,
  initialRun,
  parseRun,
  RUN_STATE_KEY,
  serializeRun,
  toPlanSteps,
  withRun,
} from "../src/lib/agent/plan-steps";

describe("plan-steps / criteria inference", () => {
  it("assigns a contract to every step, never an empty one", () => {
    const steps = toPlanSteps(["上传与数据校验", "质控与过滤", "比对", "定量", "差异分析", "富集分析", "绘图"]);
    for (const s of steps) {
      assert.match(s.stepId, STEP_ID_RE, s.stepId);
      assert.ok(s.acceptanceCriteria.length > 0, `${s.objective} criteria`);
      assert.ok(s.expectedOutputs.length > 0, `${s.objective} outputs`);
      assert.ok(s.objective.length > 0);
    }
    assert.equal(new Set(steps.map((s) => s.stepId)).size, steps.length, "step ids must be unique");
  });

  it("requires the columns a step's output must actually have", () => {
    assert.deepEqual(criteriaFor("差异分析（DESeq2）").criteria, ["has_column:gene", "has_column:padj", "rows>=1"]);
    assert.deepEqual(criteriaFor("plot volcano").criteria, ["artifacts>=1"]);
    assert.deepEqual(criteriaFor("定量 counts 表达矩阵").criteria, ["has_column:gene", "rows>=1"]);
    assert.deepEqual(criteriaFor("质控 trim fastp").criteria, ["non_empty"]);
  });

  it("falls back to a conservative contract for an unknown step", () => {
    assert.deepEqual(criteriaFor("神秘的第七步").criteria, ["non_empty"]);
  });

  it("orders specificity so 质控 does not win over 定量", () => {
    // Both keywords appear; the quant preset is more specific and listed later.
    assert.deepEqual(criteriaFor("counts 质控后定量").criteria, ["has_column:gene", "rows>=1"]);
  });

  it("slugs ASCII labels and positionally ids non-ASCII ones", () => {
    const steps = toPlanSteps(["deseq2 differential expression", "差异分析"]);
    assert.equal(steps[0].stepId, "01_deseq2_differential_expr");
    assert.equal(steps[1].stepId, "02_step2");
  });
});

describe("plan-steps / run persistence", () => {
  const steps = toPlanSteps(["质控", "差异分析"]);

  it("creates a run and round-trips it through a plan's params", () => {
    const run = initialRun("plan_123", steps);
    assert.equal(run.runId, "run_plan_123");
    assert.equal(run.phase, "intake");

    const params = withRun({ goal: "肺癌 bulk RNA-Seq" }, run);
    assert.equal(params.goal, "肺癌 bulk RNA-Seq");

    const back = parseRun(params);
    assert.ok(back);
    assert.equal(back.runId, run.runId);
    assert.deepEqual(
      back.steps.map((s) => s.stepId),
      steps.map((s) => s.stepId),
    );
    assert.equal(params[RUN_STATE_KEY], serializeRun(run));
  });

  it("returns null instead of throwing for a plan with no run", () => {
    assert.equal(parseRun({}), null);
    assert.equal(parseRun({ [RUN_STATE_KEY]: "not json{" }), null);
    assert.equal(parseRun({ [RUN_STATE_KEY]: JSON.stringify({ runId: "x" }) }), null);
  });

  it("accepts an already-parsed run object as well as a string", () => {
    const run = initialRun("plan_9", steps);
    assert.equal(parseRun({ [RUN_STATE_KEY]: run })?.runId, run.runId);
  });
});

describe("plan-steps / a drafted plan is gate-able end to end", () => {
  it("runs and gates a real 分析计划", () => {
    const steps = toPlanSteps(["上传与数据校验", "差异分析（DESeq2）"]);
    const run = initialRun("plan_e2e", steps);

    // intake → plan → execute
    let state: RunState = startExecution(advance(run, "plan"));

    state = recordStepArtifacts(state, [{ name: "blobs/u/counts.tsv", rows: 12, columns: ["gene", "ctrl", "treat"] }]);
    assert.equal(state.phase, "check", "step 1 criteria are just non_empty");
    state = passGate(state, { runId: "run_plan_e2e", overallStatus: "pass", checks: [{ name: "input_ok", status: "pass" }] });
    assert.equal(state.cursor, 1);

    // The DEG step demands a padj column; a table without one is not accepted.
    state = recordStepArtifacts(state, [{ name: "deg.tsv", rows: 40, columns: ["gene", "log2FC"] }]);
    assert.equal(state.phase, "debug");
    assert.match(state.history.at(-1)?.reason ?? "", /has_column:padj/);

    state = advance(state, "execute", { reason: "补齐 padj 列后重试" });
    state = recordStepArtifacts(state, [{ name: "deg.tsv", rows: 40, columns: ["gene", "log2FC", "padj"] }]);
    state = passGate(state, { runId: "run_plan_e2e", overallStatus: "pass", checks: [{ name: "deg_ok", status: "pass" }] });

    assert.equal(state.phase, "done");
  });

  it("blocks the DEG step when the check report says the statistics failed", () => {
    const steps = toPlanSteps(["差异分析"]);
    let state: RunState = startExecution(advance(initialRun("plan_g", steps), "plan"));
    state = recordStepArtifacts(state, [{ name: "deg.tsv", rows: 40, columns: ["gene", "padj"] }]);
    assert.throws(
      () =>
        passGate(state, {
          runId: "run_plan_g",
          overallStatus: "fail",
          checks: [{ name: "padj_distribution", status: "fail", detail: "全部 padj 为 1" }],
        }),
      /padj_distribution/,
    );
  });
});
