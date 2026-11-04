import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateA1Roundtrip, type A1RoundtripEvidence } from "../src/lib/agent/runtime/a1-roundtrip-evidence";

/**
 * These fixtures encode the v49 corpus shape: real model usage exists, a run
 * receipt exists, and neither can be joined. The contract must reject that,
 * not average it into a "probably fine".
 */
function complete(overrides: Partial<A1RoundtripEvidence> = {}): A1RoundtripEvidence {
  return {
    runId: "run-1",
    rounds: [{ language: "python" }, { language: "python" }, { language: "bash" }],
    providerRequests: 4,
    usage: { runId: "run-1", calls: 4, committedCostMicrofen: 80100, runClosed: true, reconciliationReady: true },
    ...overrides,
  };
}

describe("A1 roundtrip evidence contract", () => {
  it("accepts a bound three-round run", () => {
    const verdict = evaluateA1Roundtrip(complete());
    assert.deepEqual(verdict, { pass: true, reasons: [] });
  });

  it("rejects the v49 shape: usage that carries no run id", () => {
    const verdict = evaluateA1Roundtrip(
      complete({ usage: { runId: null, calls: 4, committedCostMicrofen: 80100, runClosed: true, reconciliationReady: true } }),
    );
    assert.equal(verdict.pass, false);
    assert.ok(verdict.reasons.includes("usage_not_bound_to_run"));
  });

  it("rejects a receipt whose provider request count was never exposed", () => {
    const verdict = evaluateA1Roundtrip(complete({ providerRequests: null }));
    assert.equal(verdict.pass, false);
    assert.ok(verdict.reasons.includes("provider_requests_not_exposed"));
  });

  it("requires one more provider request than tool rounds", () => {
    const verdict = evaluateA1Roundtrip(complete({ providerRequests: 3 }));
    assert.equal(verdict.pass, false);
    assert.ok(verdict.reasons.some((r) => r.startsWith("provider_requests_mismatch")));
  });

  it("requires at least three rounds", () => {
    const verdict = evaluateA1Roundtrip(complete({ rounds: [{ language: "python" }, { language: "python" }], providerRequests: 3 }));
    assert.equal(verdict.pass, false);
    assert.ok(verdict.reasons.some((r) => r.startsWith("fewer_than_3_rounds")));
  });

  it("rejects usage that never committed cost", () => {
    const verdict = evaluateA1Roundtrip(
      complete({ usage: { runId: "run-1", calls: 4, committedCostMicrofen: 0, runClosed: true, reconciliationReady: true } }),
    );
    assert.equal(verdict.pass, false);
    assert.ok(verdict.reasons.includes("usage_cost_not_committed"));
  });

  it("rejects an open or unreconciled run", () => {
    const verdict = evaluateA1Roundtrip(
      complete({ usage: { runId: "run-1", calls: 4, committedCostMicrofen: 1, runClosed: false, reconciliationReady: false } }),
    );
    assert.equal(verdict.pass, false);
    assert.ok(verdict.reasons.includes("run_not_closed"));
    assert.ok(verdict.reasons.includes("reconciliation_not_ready"));
  });

  it("rejects a budget stop that reports success", () => {
    const verdict = evaluateA1Roundtrip(complete({ budgetStop: { runStatus: "completed", errorCode: null } }));
    assert.equal(verdict.pass, false);
    assert.ok(verdict.reasons.includes("budget_stop_reported_success"));
    assert.ok(verdict.reasons.includes("budget_stop_without_error_code"));
  });

  it("accepts a diagnosable budget stop", () => {
    const verdict = evaluateA1Roundtrip(
      complete({ budgetStop: { runStatus: "failed", errorCode: "a1_execution_budget_exhausted" } }),
    );
    assert.equal(verdict.pass, true);
  });
});
