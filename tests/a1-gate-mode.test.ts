import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { a1GateMode, unsandboxedExecutionAllowed, UNSANDBOXED_ENV } from "../src/lib/agent/a1/gate-mode";

/**
 * The rebuild is staged: the old frozen gate stays the default and the Biomni
 * gate only opens when a deployment asks for it by name. Unsandboxed execution
 * needs two independent acknowledgements, so a stray `=1` cannot hand a
 * production host to model-generated Python.
 */
describe("A1 gate mode", () => {
  it("defaults to the frozen gate", () => {
    assert.equal(a1GateMode({}), "frozen");
    assert.equal(a1GateMode({ BIOGENIUS_A1_GATE: "anything" }), "frozen");
  });

  it("opens the Biomni gate only on the exact value", () => {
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
