import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { a1GateMode, unsandboxedExecutionAllowed, UNSANDBOXED_ENV } from "../src/lib/agent/a1/gate-mode";

/**
 * Biomni is the only gate. BIOGENIUS_A1_GATE is ignored. Unsandboxed execution
 * still needs two independent acknowledgements.
 */
describe("A1 gate mode", () => {
  it("is biomni regardless of BIOGENIUS_A1_GATE", () => {
    assert.equal(a1GateMode({}), "biomni");
    assert.equal(a1GateMode({ BIOGENIUS_A1_GATE: "anything" }), "biomni");
    assert.equal(a1GateMode({ BIOGENIUS_A1_GATE: "frozen" }), "biomni");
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
