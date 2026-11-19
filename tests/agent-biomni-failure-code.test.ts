import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { a1FailureCode } from "../src/lib/agent/biomni/registry";

/**
 * `routeToA1Proposal` turns the caught value into the code the user sees, so
 * these cases are exactly what the proposal layer, the funding gate and Prisma
 * throw on the way to that catch.
 */
describe("biomni / a1 failure code", () => {
  it("keeps the codes the proposal layer throws with new Error(code)", () => {
    // src/lib/agent/runtime/a1-proposal.ts
    for (const code of ["a1_project_not_found", "a1_conversation_not_found", "a1_proposal_goal_invalid"]) {
      assert.equal(a1FailureCode(new Error(code)), code);
    }
  });

  it("keeps the funding gate's code", () => {
    // src/lib/agent/runtime/runtime-funding-context.ts: throw Error("funding_epoch_unverified")
    assert.equal(a1FailureCode(new Error("funding_epoch_unverified")), "funding_epoch_unverified");
  });

  it("reads Prisma's code property", () => {
    const uniqueViolation = Object.assign(new Error("Unique constraint failed on the fields: (`idempotencyKey`)"), { code: "P2002" });
    assert.equal(a1FailureCode(uniqueViolation), "P2002");
  });

  it("lets a code property win over the message", () => {
    const wrapped = Object.assign(new Error("a1_project_not_found"), { code: "ECONNRESET" });
    assert.equal(a1FailureCode(wrapped), "unknown");
  });

  it("degrades anything outside the whitelist to unknown", () => {
    const notAWhitelistedCode = [
      new Error("a1_project_not_found: database said no"), // message must be the code alone
      new Error("A1_PROJECT_NOT_FOUND"), // the whitelist is case sensitive
      new Error("scientific_design_invalid"), // thrown by preflight, not whitelisted
      new Error("nextflow_freeze_failed"), // thrown by preflight, not whitelisted
      new Error("connect ECONNRESET"), // transport failure
      new Error(""), // empty message
      "a1_project_not_found", // a thrown string carries no message
      { message: "a1_project_not_found" }, // a plain object is not an Error
      null,
      undefined,
    ];
    for (const thrown of notAWhitelistedCode) {
      assert.equal(a1FailureCode(thrown), "unknown", String(thrown));
    }
  });
});
