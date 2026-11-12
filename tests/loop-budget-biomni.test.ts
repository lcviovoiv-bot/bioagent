import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BIOMNI_EXECUTOR_MAX_TOOL_CALLS,
  DEFAULT_DIALOGUE_MAX_ROUNDS,
  DEFAULT_PLAN_MAX_TOOL_CALLS,
  EXECUTOR_MAX_TOOL_CALLS,
  dialogueMaxRounds,
  planMaxToolCalls,
  runMaxToolCalls,
  toolCallBudgetCeiling,
} from "../src/lib/agent/loop-budget";

/**
 * P3: the frozen gate keeps freezing the approval validator's per-plan cap; the
 * biomni gate freezes the executor's own ceiling (Biomni's recursion_limit)
 * instead of a product cap. Since D1 the biomni gate is the default, so the
 * executor ceiling applies unless `BIOGENIUS_A1_GATE=frozen` is set explicitly.
 */
describe("biomni tool-call budget selection", () => {
  it("keeps the per-plan cap and applies the frozen ceiling only by explicit switch", () => {
    assert.equal(DEFAULT_PLAN_MAX_TOOL_CALLS, 100);
    assert.equal(EXECUTOR_MAX_TOOL_CALLS, 100);
    assert.equal(planMaxToolCalls({}), 100);
    // The default gate is biomni, so the executor ceiling applies by default.
    assert.equal(runMaxToolCalls({}), 500);
    assert.equal(toolCallBudgetCeiling({}), 500);
    // The frozen gate is still reachable through the explicit rollback switch.
    assert.equal(runMaxToolCalls({ BIOGENIUS_A1_GATE: "frozen" }), 100);
    assert.equal(toolCallBudgetCeiling({ BIOGENIUS_A1_GATE: "frozen" }), 100);
    assert.equal(runMaxToolCalls({ BIOGENIUS_A1_GATE: "anything" }), 500);
    assert.equal(planMaxToolCalls({ BIOGENIUS_PLAN_MAX_TOOL_CALLS: "12" }), 12);
    // A deployment cannot raise the frozen plan cap past the approval ceiling.
    assert.equal(planMaxToolCalls({ BIOGENIUS_PLAN_MAX_TOOL_CALLS: "500" }), 100);
  });

  it("uses the executor ceiling in biomni mode and ignores the per-plan cap", () => {
    assert.equal(BIOMNI_EXECUTOR_MAX_TOOL_CALLS, 500);
    assert.equal(runMaxToolCalls({ BIOGENIUS_A1_GATE: "biomni" }), 500);
    assert.equal(toolCallBudgetCeiling({ BIOGENIUS_A1_GATE: "biomni" }), 500);
    // A stale deployment env value must not shrink the biomni budget.
    assert.equal(runMaxToolCalls({ BIOGENIUS_A1_GATE: "biomni", BIOGENIUS_PLAN_MAX_TOOL_CALLS: "12" }), 500);
    // The per-plan helper itself is untouched by the gate.
    assert.equal(planMaxToolCalls({ BIOGENIUS_A1_GATE: "biomni" }), 100);
  });

  it("keeps the dialogue round budget unlimited regardless of the gate", () => {
    assert.equal(DEFAULT_DIALOGUE_MAX_ROUNDS, Number.POSITIVE_INFINITY);
    assert.equal(dialogueMaxRounds({}), Number.POSITIVE_INFINITY);
    assert.equal(dialogueMaxRounds({ BIOGENIUS_A1_GATE: "biomni" }), Number.POSITIVE_INFINITY);
  });
});

/**
 * The approved execution snapshot is the second validator the frozen budget
 * passes through. It must follow the same gate ceiling, or a biomni approval
 * would be issued by the route and refused at dispatch.
 */
describe("biomni tool-call ceiling in the execution policy snapshot", () => {
  const sha = "a".repeat(64);
  const policy = {
    schema: 1 as const,
    executorSelector: "a1-broker-docker-v1" as const,
    policyVersion: "a1-docker-policy-candidate-v1" as const,
    outputPolicyVersion: "a1-output-policy-candidate-v1" as const,
    image: `fixture.invalid/synthetic-only@sha256:${sha}`,
    resources: { total_memory_mib: 512, controller_memory_mib: 64, payload_memory_mib: 448, total_cpu_millis: 2000, controller_cpu_millis: 200, payload_cpu_millis: 1800, cumulative_cpu_millis: 60000, pids: 64, scratch_mib: 64, wall_seconds: 30 },
  };
  const planJson = JSON.stringify({ cpus: 2, memMb: 512, timeSec: 30, sampleCount: 1, params: { execution: "a1", outputFiles: [] } });
  const budgetJson = (maxToolCalls: number) => JSON.stringify({ cpuSeconds: 60, memoryMb: 512, maxToolCalls, maxCostFen: 0 });

  it("keeps the frozen 100 ceiling", async () => {
    process.env.BIOGENIUS_A1_GATE = "frozen";
    const { validateCandidateDockerPolicy } = await import("../src/lib/agent/runtime/a1-execution-policy-snapshot");
    assert.doesNotThrow(() => validateCandidateDockerPolicy(policy, planJson, budgetJson(100)));
    assert.throws(() => validateCandidateDockerPolicy(policy, planJson, budgetJson(101)), /approved_budget_invalid/);
    assert.throws(() => validateCandidateDockerPolicy(policy, planJson, budgetJson(500)), /approved_budget_invalid/);
  });

  it("accepts the executor ceiling only while the biomni gate is open", async () => {
    process.env.BIOGENIUS_A1_GATE = "biomni";
    try {
      const { validateCandidateDockerPolicy } = await import("../src/lib/agent/runtime/a1-execution-policy-snapshot");
      assert.doesNotThrow(() => validateCandidateDockerPolicy(policy, planJson, budgetJson(500)));
      assert.throws(() => validateCandidateDockerPolicy(policy, planJson, budgetJson(501)), /approved_budget_invalid/);
    } finally {
      delete process.env.BIOGENIUS_A1_GATE;
    }
  });
});
