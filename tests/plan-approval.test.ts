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

const seal = (overrides: Partial<Parameters<typeof sealApproval>[0]> = {}) => sealApproval({
  planId: "p1", revision: 1, params, files, budget, ...overrides,
});
const current = (overrides: Partial<{
  planId: string;
  revision: number;
  params: Record<string, unknown>;
  files: ApprovalInputFile[];
  budget: ApprovalBudget;
}> = {}) => ({ planId: "p1", revision: 1, params, files, budget, ...overrides });

describe("plan approval binding", () => {
  it("seals the same inputs to the same fingerprint (idempotent)", () => {
    const a = seal();
    const b = seal();
    assert.equal(a.inputHash, b.inputHash);
    assert.equal(a.approvalHash, b.approvalHash);
  });

  it("is deterministic regardless of object key order", () => {
    const h1 = computeInputHash({ a: 1, b: 2 }, files);
    const h2 = computeInputHash({ b: 2, a: 1 }, files);
    assert.equal(h1, h2);
    assert.equal(stableJson({ a: 1, b: 2 }), stableJson({ b: 2, a: 1 }));
  });

  it("is deterministic regardless of file order and hex case", () => {
    const h1 = computeInputHash(params, files);
    const h2 = computeInputHash(params, [...files].reverse().map((f) => ({ ...f, sha256: f.sha256.toUpperCase() })));
    assert.equal(h1, h2);
  });

  it("stays valid when nothing changed", () => {
    assert.deepEqual(approvalStatus(seal(), current()), { valid: true });
  });

  it("sorts distinct Unicode file ids deterministically without locale collation", () => {
    const unicodeFiles = [{ id: "ä", sha256: "a".repeat(64) }, { id: "a\u0308", sha256: "b".repeat(64) }];
    assert.equal(computeInputHash(params, unicodeFiles), computeInputHash(params, [...unicodeFiles].reverse()));
  });

  it("voids an approval when plan identity or revision changes", () => {
    const approval = seal();
    assert.deepEqual(approvalStatus(approval, current({ planId: "p2" })), { valid: false, reason: "plan_changed" });
    assert.deepEqual(approvalStatus(approval, current({ revision: 2 })), { valid: false, reason: "revision_changed" });
  });

  it("voids an approval when params or files change", () => {
    const approval = seal();
    assert.deepEqual(approvalStatus(approval, current({ params: { ...params, fdr: 0.01 } })), { valid: false, reason: "input_changed" });
    const changed = [{ id: "f1", sha256: "c".repeat(64) }, files[1]];
    assert.deepEqual(approvalStatus(approval, current({ files: changed })), { valid: false, reason: "input_changed" });
    assert.equal(approvalStatus(approval, current({ files: [files[0]] })).valid, false);
    assert.equal(approvalStatus(approval, current({ files: [...files, { id: "f3", sha256: "d".repeat(64) }] })).valid, false);
  });

  it("binds all budget fields into the approval", () => {
    const approval = seal();
    assert.deepEqual(approvalStatus(approval, current({ budget: { ...budget, maxFen: 999 } })), { valid: false, reason: "budget_changed" });
    assert.deepEqual(approvalStatus(approval, current({ budget: { ...budget, cpus: 7 } })), { valid: false, reason: "budget_changed" });
  });

  it("copies the budget so caller mutation cannot alter an issued approval", () => {
    const mutableBudget = { ...budget };
    const approval = sealApproval({ planId: "p1", revision: 1, params, files, budget: mutableBudget });
    mutableBudget.maxFen = 0;
    assert.equal(approval.budget.maxFen, 1000);
    assert.equal(budgetAllows(approval, 1000), true);
  });

  it("rejects malformed or unreasonable budgets at seal time", () => {
    for (const bad of [
      { ...budget, maxFen: -1 },
      { ...budget, maxFen: Number.NaN },
      { ...budget, maxFen: Number.POSITIVE_INFINITY },
      { ...budget, cpus: 0 },
      { ...budget, cpus: 1.5 },
      { ...budget, memMb: Number.MAX_SAFE_INTEGER + 1 },
      { ...budget, timeSec: 31_536_001 },
    ]) assert.throws(() => seal({ budget: bad }));
  });

  it("rejects invalid freezes and resources instead of allowing NaN or negatives", () => {
    const approval = seal();
    assert.equal(budgetAllows(approval, 1000), true);
    assert.equal(budgetAllows(approval, 1001), false);
    for (const amount of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5]) assert.equal(budgetAllows(approval, amount), false);
    assert.equal(resourcesWithinBudget(approval, { cpus: 8, memMb: 32000, timeSec: 3600 }), true);
    assert.equal(resourcesWithinBudget(approval, { cpus: 9, memMb: 32000, timeSec: 3600 }), false);
    assert.equal(resourcesWithinBudget(approval, { cpus: -1, memMb: 1, timeSec: 1 }), false);
    assert.equal(resourcesWithinBudget(approval, { cpus: Number.NaN, memMb: 1, timeSec: 1 }), false);
    assert.equal(resourcesWithinBudget(approval, { cpus: 1, memMb: Number.POSITIVE_INFINITY, timeSec: 1 }), false);
    assert.equal(resourcesWithinBudget(approval, { cpus: 1, memMb: 1, timeSec: 0 }), false);
    const corrupt = { ...approval, budget: { ...budget, maxFen: Number.NaN } } as typeof approval;
    assert.equal(budgetAllows(corrupt, 0), false);
  });

  it("rejects invalid plan inputs, hashes, duplicate ids and non-JSON params", () => {
    assert.throws(() => seal({ planId: "  " }));
    assert.throws(() => seal({ revision: 0 }));
    assert.throws(() => seal({ files: [...files, files[0]] }));
    assert.throws(() => seal({ files: [{ id: "f1", sha256: "not-a-hash" }] }));
    assert.throws(() => seal({ params: { value: Number.NaN } }));
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    assert.throws(() => seal({ params: cyclic }));
  });

  it("refuses edited stored seals and malformed current state", () => {
    const approval = seal();
    assert.deepEqual(approvalStatus({ ...approval, approvalHash: "0".repeat(64) }, current()), { valid: false, reason: "approval_invalid" });
    assert.deepEqual(approvalStatus(approval, current({ budget: { ...budget, maxFen: -1 } })), { valid: false, reason: "approval_invalid" });
  });
});
