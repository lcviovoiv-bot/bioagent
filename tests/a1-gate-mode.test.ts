import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { a1GateMode, unsandboxedExecutionAllowed, UNSANDBOXED_ENV } from "../src/lib/agent/a1/gate-mode";

/**
 * Decision D1 (2026-11-09) made the Biomni flow the only path: no approval,
 * no clarification, no wallet pre-freeze. The Biomni gate is the default and
 * `BIOGENIUS_A1_GATE=frozen` remains as the explicit rollback switch.
 * Unsandboxed execution needs two independent acknowledgements, so a stray
 * `=1` cannot hand a production host to model-generated Python.
 */
describe("A1 gate mode", () => {
  it("defaults to the Biomni gate", () => {
    assert.equal(a1GateMode({}), "biomni");
    assert.equal(a1GateMode({ BIOGENIUS_A1_GATE: "anything" }), "biomni");
  });

  it("keeps frozen as an explicit rollback switch", () => {
    assert.equal(a1GateMode({ BIOGENIUS_A1_GATE: "frozen" }), "frozen");
    assert.equal(a1GateMode({ BIOGENIUS_A1_GATE: "biomni" }), "biomni");
  });

  it("refuses unsandboxed execution unless both opt-ins are present", () => {
    assert.equal(unsandboxedExecutionAllowed({}), false);
    assert.equal(unsandboxedExecutionAllowed({ [UNSANDBOXED_ENV]: "1" }), false);
    assert.equal(unsandboxedExecutionAllowed({ BIOGENIUS_A1_UNSANDBOXED_CONFIRM: "i-understand-host-access" }), false);
    assert.equal(
      unsandboxedExecutionAllowed({ [UNSANDBOXED_ENV]: "1", BIOGENIUS_A1_UNSANDBOXED_CONFIRM: "i-understand-host-access" }),
      true,
    );
  });
});
