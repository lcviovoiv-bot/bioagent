import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  advance,
  createRun,
  evaluateCriterion,
  GateBlockedError,
  MAX_STEP_ATTEMPTS,
  passGate,
  recordStepArtifacts,
  retryAfterDebug,
  startExecution,
  TransitionError,
  type CheckReport,
  type PlanStep,
  type RunState,
  type StepArtifact,
} from "../src/lib/agent/orchestrator";

const step = (stepId: string, criteria: string[] = ["non_empty"]): PlanStep => ({
  stepId,
  objective: `do ${stepId}`,
  acceptanceCriteria: criteria,
  expectedOutputs: ["out"],
});

const report = (runId: string, status: "pass" | "fail" = "pass"): CheckReport => ({
  runId,
  overallStatus: status,
  checks: [{ name: "smoke", status }],
});

/** Drive a fresh run to the `execute` phase of its first step. */
function toExecute(steps: PlanStep[]): RunState {
  const run = createRun({ runId: "run_test", steps });
  return startExecution(advance(run, "plan"));
}

describe("orchestrator / plan contract", () => {
  it("rejects step ids that break the NN_slug convention", () => {
    assert.throws(() => createRun({ runId: "r", steps: [step("qc")] }), /NN_slug/);
    assert.doesNotThrow(() => createRun({ runId: "r", steps: [step("01_qc")] }));
  });

  it("requires acceptance criteria and expected outputs (BioMaster parity)", () => {
    assert.throws(
      () => createRun({ runId: "r", steps: [{ ...step("01_qc"), acceptanceCriteria: [] }] }),
      /acceptance_criteria/,
    );
    assert.throws(
      () => createRun({ runId: "r", steps: [{ ...step("01_qc"), expectedOutputs: [] }] }),
      /expected_outputs/,
    );
    assert.throws(() => createRun({ runId: "r", steps: [] }), /至少需要 1 个步骤/);
  });

  it("starts in intake", () => {
    assert.equal(createRun({ runId: "r", steps: [step("01_qc")] }).phase, "intake");
  });
});

describe("orchestrator / legal transitions", () => {
  it("throws on an illegal edge", () => {
    const run = createRun({ runId: "r", steps: [step("01_qc")] });
    assert.throws(() => advance(run, "execute"), TransitionError);
    assert.throws(() => advance(run, "done"), TransitionError);
  });

  it("allows the documented edges and records history", () => {
    const run = createRun({ runId: "r", steps: [step("01_qc")] });
    const planned = advance(run, "plan");
    assert.equal(planned.phase, "plan");
    assert.equal(planned.history.length, 2);
    assert.equal(planned.history[1].reason, undefined);
    assert.doesNotThrow(() => advance(planned, "execute"));
  });

  it("allows re-planning after a hard failure", () => {
    const failed = advance(createRun({ runId: "r", steps: [step("01_qc")] }), "failed");
    assert.equal(advance(failed, "plan").phase, "plan");
  });
});

describe("orchestrator / acceptance criteria DSL", () => {
  const arts: StepArtifact[] = [
    { name: "counts.tsv", rows: 100, cols: 4, columns: ["gene", "ctrl", "treat", "padj"] },
    { name: "qc/report.txt", rows: 5 },
  ];

  it("evaluates thresholds over artifacts", () => {
    assert.equal(evaluateCriterion("rows>=1", arts).ok, true);
    assert.equal(evaluateCriterion("rows>1000", arts).ok, false);
    assert.equal(evaluateCriterion("cols>=4", arts).ok, true);
    assert.equal(evaluateCriterion("artifacts>=2", arts).ok, true);
    assert.equal(evaluateCriterion("nonEmptyArtifacts>=2", arts).ok, true);
    assert.equal(evaluateCriterion("non_empty", arts).ok, true);
  });

  it("evaluates named artifacts and columns", () => {
    assert.equal(evaluateCriterion("exists:counts.tsv", arts).ok, true);
    // Suffix matching lets a nested output dir still satisfy `exists:`.
    assert.equal(evaluateCriterion("exists:report.txt", arts).ok, true);
    assert.equal(evaluateCriterion("exists:missing.tsv", arts).ok, false);
    assert.equal(evaluateCriterion("artifact:counts.tsv>=100", arts).ok, true);
    assert.equal(evaluateCriterion("artifact:counts.tsv>=101", arts).ok, false);
    assert.equal(evaluateCriterion("has_column:PADJ", arts).ok, true);
    assert.equal(evaluateCriterion("has_column:log2FC", arts).ok, false);
  });

  it("fails closed on an unrecognised criterion", () => {
    const r = evaluateCriterion("looks good to me", arts);
    assert.equal(r.ok, false);
    assert.match(r.detail, /无法识别/);
  });

  it("counts a zero-row artifact as empty", () => {
    assert.equal(evaluateCriterion("non_empty", [{ name: "z.tsv", rows: 0 }]).ok, false);
    assert.equal(evaluateCriterion("non_empty", []).ok, false);
  });
});

describe("orchestrator / execute → debug", () => {
  it("passes to check when criteria hold", () => {
    const run = recordStepArtifacts(toExecute([step("01_qc")]), [{ name: "qc.txt", rows: 3 }]);
    assert.equal(run.phase, "check");
    assert.equal(run.attempts[0].status, "done");
    assert.equal(run.attempts[0].attempts, 1);
  });

  it("diverts to debug when criteria fail, without pretending the step is done", () => {
    const run = recordStepArtifacts(toExecute([step("01_qc")]), [{ name: "qc.txt", rows: 0 }]);
    assert.equal(run.phase, "debug");
    assert.equal(run.attempts[0].status, "running");
    assert.match(run.history.at(-1)?.reason ?? "", /non_empty/);
  });

  it("fails the run after the attempt budget is spent", () => {
    let run = toExecute([step("01_qc")]);
    for (let i = 1; i <= MAX_STEP_ATTEMPTS; i++) {
      run = recordStepArtifacts(run, [{ name: "qc.txt", rows: 0 }]);
      if (i < MAX_STEP_ATTEMPTS) {
        assert.equal(run.phase, "debug");
        run = retryAfterDebug(run);
      }
    }
    assert.equal(run.phase, "failed");
    assert.equal(run.attempts[0].status, "failed");
    assert.equal(run.attempts[0].attempts, MAX_STEP_ATTEMPTS);
  });

  it("refuses to record artifacts outside the execute phase", () => {
    assert.throws(() => recordStepArtifacts(createRun({ runId: "r", steps: [step("01_qc")] }), []), TransitionError);
  });
});

describe("orchestrator / the check gate", () => {
  it("completes a single-step run when the report passes", () => {
    const run = recordStepArtifacts(toExecute([step("01_qc")]), [{ name: "qc.txt", rows: 3 }]);
    assert.equal(passGate(run, report("run_test")).phase, "done");
  });

  it("blocks on overall_status=fail and says which check failed", () => {
    const run = recordStepArtifacts(toExecute([step("01_qc")]), [{ name: "qc.txt", rows: 3 }]);
    assert.throws(
      () => passGate(run, report("run_test", "fail")),
      (e: unknown) => {
        assert.ok(e instanceof GateBlockedError);
        assert.match(e.message, /overall_status/);
        return true;
      },
    );
  });

  it("blocks when the report belongs to a different run", () => {
    const run = recordStepArtifacts(toExecute([step("01_qc")]), [{ name: "qc.txt", rows: 3 }]);
    assert.throws(() => passGate(run, report("run_other")), /run_id/);
  });

  it("blocks when an individual check in a passing report failed", () => {
    const run = recordStepArtifacts(toExecute([step("01_qc")]), [{ name: "qc.txt", rows: 3 }]);
    const mixed: CheckReport = {
      runId: "run_test",
      overallStatus: "pass",
      checks: [
        { name: "ok", status: "pass" },
        { name: "bad", status: "fail", detail: "N50 too low" },
      ],
    };
    assert.throws(() => passGate(run, mixed), /check:bad/);
  });

  it("re-checks criteria at the gate, so a tampered attempt cannot smuggle a step through", () => {
    const run = recordStepArtifacts(toExecute([step("01_qc", ["rows>=1"])]), [{ name: "qc.txt", rows: 3 }]);
    // Simulate a record whose stored verdict was tampered to "passed".
    const tampered: RunState = {
      ...run,
      attempts: run.attempts.map((a) => ({
        ...a,
        criteria: a.criteria.map((c) => ({ ...c, ok: true })),
        artifacts: [{ name: "qc.txt", rows: 0 }], // but the artifacts say 0 rows
      })),
    };
    assert.throws(() => passGate(tampered, report("run_test")), /rows>=1/);
  });

  it("moves to the next step in execute after a passing gate", () => {
    const run = recordStepArtifacts(toExecute([step("01_qc"), step("02_deg", ["has_column:padj"])]), [
      { name: "qc.txt", rows: 3 },
    ]);
    const next = passGate(run, report("run_test"));
    assert.equal(next.phase, "execute");
    assert.equal(next.cursor, 1);
    assert.equal(next.attempts[1].status, "running");
    assert.equal(next.attempts[0].status, "done");
  });

  it("refuses to gate outside the check phase", () => {
    assert.throws(() => passGate(toExecute([step("01_qc")]), report("run_test")), TransitionError);
  });
});

describe("orchestrator / end to end", () => {
  it("runs a two-step plan to completion", () => {
    let run: RunState = toExecute([
      step("01_qc", ["non_empty"]),
      step("02_deg", ["has_column:padj", "rows>=1"]),
    ]);

    run = recordStepArtifacts(run, [{ name: "qc/report.txt", rows: 4 }]);
    assert.equal(run.phase, "check");
    run = passGate(run, report("run_test"));
    assert.equal(run.phase, "execute");
    assert.equal(run.cursor, 1);

    // Step 2 first fails (no padj column), is debugged, then succeeds.
    run = recordStepArtifacts(run, [{ name: "deg.tsv", rows: 10, columns: ["gene", "log2FC"] }]);
    assert.equal(run.phase, "debug");
    run = retryAfterDebug(run);
    run = recordStepArtifacts(run, [{ name: "deg.tsv", rows: 10, columns: ["gene", "log2FC", "padj"] }]);
    run = passGate(run, report("run_test"));

    assert.equal(run.phase, "done");
    assert.equal(run.attempts.every((a) => a.status === "done"), true);
  });
});
