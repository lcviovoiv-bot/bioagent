import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  describeError,
  ERROR_COPY,
  ERROR_REGISTRY,
  FAILURE_STAGE_LABELS,
  FAILURE_STAGES,
  inferFailureStage,
  isFailureStage,
  UNKNOWN_ERROR_COPY,
} from "../src/lib/agent/error-registry";

/**
 * The registry is the single source of failure copy (W3). These cases pin the
 * parts that must never drift: four stages only, no code without copy, and an
 * unknown code stays visible instead of turning into a blank or a fake success.
 */
describe("failure stages", () => {
  it("is exactly the four stages the UI can act on", () => {
    assert.deepEqual(
      [...FAILURE_STAGES],
      ["plan_validation", "plan_create_billing", "sandbox_execution", "artifact_publish"],
    );
    for (const stage of FAILURE_STAGES) assert.ok(FAILURE_STAGE_LABELS[stage]?.length, `${stage} needs a label`);
  });

  it("rejects anything that is not a stage", () => {
    assert.equal(isFailureStage("sandbox_execution"), true);
    assert.equal(isFailureStage("sandbox"), false);
    assert.equal(isFailureStage(null), false);
  });
});

describe("error registry", () => {
  it("gives every code a stage, copy and http status", () => {
    for (const [code, spec] of Object.entries(ERROR_REGISTRY)) {
      assert.ok(isFailureStage(spec.stage), `${code} has an invalid stage`);
      assert.ok(spec.copyZh.trim().length > 0, `${code} has empty copy`);
      assert.ok(!spec.copyZh.includes(code), `${code} must not leak the raw code in its copy`);
      assert.ok(Number.isInteger(spec.http) && spec.http >= 400, `${code} has a bad http status`);
    }
  });

  it("describes a known code without leaking it and marks it retryable when it is", () => {
    const described = describeError("artifact_storage_unavailable");
    assert.equal(described.known, true);
    assert.equal(described.stage, "artifact_publish");
    assert.equal(described.retryable, true);
    assert.equal(described.http, 503);
    assert.ok(!described.copyZh.includes("artifact_storage_unavailable"));
  });

  it("keeps an unknown code visible instead of pretending success", () => {
    const described = describeError("some_future_code");
    assert.equal(described.known, false);
    assert.equal(described.stage, null);
    assert.equal(described.copyZh, UNKNOWN_ERROR_COPY);
    assert.equal(described.code, "some_future_code");
    assert.equal(describeError(undefined).known, false);
    assert.equal(describeError("  ").code, "");
  });

  it("infers the persisted stage, and refuses to guess", () => {
    assert.equal(inferFailureStage("plan_invalid"), "plan_validation");
    assert.equal(inferFailureStage("funding_outcome_unknown"), "plan_create_billing");
    assert.equal(inferFailureStage("review_model_failed"), "sandbox_execution");
    assert.equal(inferFailureStage("archive_too_large"), "artifact_publish");
    assert.equal(inferFailureStage("not_a_real_code"), null);
  });

  it("exports the legacy Record<code, string> projection used by older call sites", () => {
    for (const [code, spec] of Object.entries(ERROR_REGISTRY)) {
      assert.equal(ERROR_COPY[code], spec.copyZh, `${code} copy drifted between the two exports`);
    }
  });
});
