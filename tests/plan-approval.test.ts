import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  approvalStatus,
  budgetAllows,
  computeInputHash,
  resourcesWithinBudget,
  sealApproval,
  stableJson,
  type ApprovalBudget,
  type ApprovalInputFile,
} from "../src/lib/agent/plan-approval";

const budget: ApprovalBudget = { maxFen: 1000, cpus: 8, memMb: 32000, timeSec: 3600 };
const files: ApprovalInputFile[] = [
  { id: "f1", sha256: "a".repeat(64) },
  { id: "f2", sha256: "b".repeat(64) },
];
const params = { method: "deseq2", contrast: ["A", "B"], fdr: 0.05 };

describe("plan approval binding", () => {
  it("seals the same inputs to the same fingerprint (idempotent)", () => {
    const a = sealApproval({ planId: "p1", revision: 1, params, files, budget });
    const b = sealApproval({ planId: "p1", revision: 1, params, files, budget });
    assert.equal(a.inputHash, b.inputHash);
  });

  it("is deterministic regardless of object key order", () => {
    const h1 = computeInputHash({ a: 1, b: 2 }, files);
    const h2 = computeInputHash({ b: 2, a: 1 }, files);
    assert.equal(h1, h2);
    assert.equal(stableJson({ a: 1, b: 2 }), stableJson({ b: 2, a: 1 }));
  });

  it("is deterministic regardless of file order", () => {
    const h1 = computeInputHash(params, files);
    const h2 = computeInputHash(params, [...files].reverse());
    assert.equal(h1, h2);
  });

  it("stays valid when nothing changed", () => {
    const approval = sealApproval({ planId: "p1", revision: 1, params, files, budget });
    assert.deepEqual(approvalStatus(approval, { revision: 1, params, files }), { valid: true });
  });

  it("voids an approval when the plan revision bumps", () => {
    const approval = sealApproval({ planId: "p1", revision: 1, params, files, budget });
    const status = approvalStatus(approval, { revision: 2, params, files });
    assert.deepEqual(status, { valid: false, reason: "revision_changed" });
  });

  it("voids an approval when params change", () => {
    const approval = sealApproval({ planId: "p1", revision: 1, params, files, budget });
    const status = approvalStatus(approval, { revision: 1, params: { ...params, fdr: 0.01 }, files });
    assert.deepEqual(status, { valid: false, reason: "input_changed" });
  });

  it("voids an approval when an input file changes content", () => {
    const approval = sealApproval({ planId: "p1", revision: 1, params, files, budget });
    const changed = [{ id: "f1", sha256: "c".repeat(64) }, files[1]];
    const status = approvalStatus(approval, { revision: 1, params, files: changed });
    assert.deepEqual(status, { valid: false, reason: "input_changed" });
  });

  it("voids an approval when an input file is added or removed", () => {
    const approval = sealApproval({ planId: "p1", revision: 1, params, files, budget });
    assert.equal(
      approvalStatus(approval, { revision: 1, params, files: [files[0]] }).valid,
      false,
    );
    assert.equal(
      approvalStatus(approval, { revision: 1, params, files: [...files, { id: "f3", sha256: "d".repeat(64) }] }).valid,
      false,
    );
  });

  it("rejects a freeze above the approved credit ceiling", () => {
    const approval = sealApproval({ planId: "p1", revision: 1, params, files, budget });
    assert.equal(budgetAllows(approval, 1000), true);
    assert.equal(budgetAllows(approval, 1001), false);
  });

  it("rejects resources above the approved ceiling", () => {
    const approval = sealApproval({ planId: "p1", revision: 1, params, files, budget });
    assert.equal(resourcesWithinBudget(approval, { cpus: 8, memMb: 32000, timeSec: 3600 }), true);
    assert.equal(resourcesWithinBudget(approval, { cpus: 9, memMb: 32000, timeSec: 3600 }), false);
    assert.equal(resourcesWithinBudget(approval, { cpus: 8, memMb: 32001, timeSec: 3600 }), false);
    assert.equal(resourcesWithinBudget(approval, { cpus: 8, memMb: 32000, timeSec: 3601 }), false);
  });
});
