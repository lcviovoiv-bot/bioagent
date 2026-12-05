import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALL_BIOAGENT_TOOLS, PARAM_PARITY_SIMPLIFICATIONS } from "../src/lib/agent/biomni/registry";

type Matrix = {
  summary: {
    inventoryTools: number;
    registryTools: number;
    matrixTools: number;
    registryOnlyTools: number;
    registered: number;
    unregistered: number;
    native: number;
    routed: number;
    runnable: number;
    runnableUnknown: number;
    validated: number;
    validatedVerifiable: number;
    validatedMirrorParity: number;
    validatedUpstreamDirect: number;
    validatedNote: string;
    blocked: number;
    paramParityDiffs: number;
    paramParityByCategory: Record<string, number>;
    inventoryVersionHash: string;
  };
  tools: {
    module: string;
    name: string;
    registered: boolean;
    kind: "native" | "routed" | null;
    discoverable: boolean;
    runnable: boolean | null;
    validated: boolean;
    nativeCallable: boolean;
    planDraftable: boolean;
    testReferenced: boolean;
    testReferenceFiles: string[];
    blocked: boolean;
    blockedReason: string | null;
    pipelineId: string | null;
    needs: string[];
    inInventory: boolean;
    executionStatus: string | null;
    paramParity: {
      category: string;
      pythonOnly: string[];
      tsOnly: string[];
      requiredMismatch: { name: string; ts: boolean; python: boolean }[];
    } | null;
    oracleReceipt: {
      status: string;
      parityModes: string[];
      cases: number;
      testFiles: string[];
      stale: boolean;
      executed: boolean;
      validated: boolean;
      validationKind?: "mirror-parity" | "upstream-direct" | null;
    } | null;
  }[];
};

const REGISTRY_TOOLS = ALL_BIOAGENT_TOOLS();
const matrix = JSON.parse(
  readFileSync(join(process.cwd(), "data", "biomni-tools", "tool-matrix.json"), "utf8"),
) as Matrix;

describe("biomni / tool coverage matrix", () => {
  it("has a unique key per tool", () => {
    const keys = matrix.tools.map((t) => `${t.module}\u0000${t.name}`);
    assert.equal(new Set(keys).size, keys.length);
  });

  it("summary is internally consistent", () => {
    const s = matrix.summary;
    assert.equal(s.matrixTools, matrix.tools.length);
    assert.equal(s.registered, matrix.tools.filter((t) => t.registered).length);
    assert.equal(s.unregistered, matrix.tools.filter((t) => !t.registered).length);
    assert.equal(s.native, matrix.tools.filter((t) => t.kind === "native").length);
    assert.equal(s.routed, matrix.tools.filter((t) => t.kind === "routed").length);
    assert.equal(s.runnable, matrix.tools.filter((t) => t.runnable).length);
    assert.equal(s.validated, matrix.tools.filter((t) => t.validated).length);
    assert.equal(s.blocked, matrix.tools.filter((t) => t.blocked).length);
    assert.equal(s.paramParityDiffs, matrix.tools.filter((t) => t.paramParity).length);
    assert.equal(s.registryTools, REGISTRY_TOOLS.length);
  });

  it("distinguishes registry presence from native model discovery", () => {
    const byKey = new Map(matrix.tools.map((t) => [`${t.module}\u0000${t.name}`, t]));
    for (const reg of REGISTRY_TOOLS) {
      const row = byKey.get(`${reg.module}\u0000${reg.name}`);
      assert.ok(row, `matrix missing registry tool ${reg.module}.${reg.name}`);
      assert.equal(row.registered, true);
      assert.equal(row.discoverable, reg.kind === "native");
      assert.equal(row.kind, reg.kind);
      assert.equal(row.pipelineId ?? null, reg.pipelineId ?? null);
    }
  });

  it("marks every unregistered tool blocked with a reason", () => {
    for (const t of matrix.tools) {
      if (!t.registered) {
        assert.equal(t.blocked, true, `${t.module}.${t.name}`);
        assert.ok(t.blockedReason, `${t.module}.${t.name}`);
        assert.equal(t.kind, null);
        assert.equal(t.pipelineId, null);
      }
    }
  });

  it("does not turn plan drafting into runtime executability", () => {
    for (const t of matrix.tools) {
      if (t.kind === "routed") {
        // Routed tools never execute through the approved runtime; an A-batch
        // oracle receipt proves the offline call path, not plan routing.
        const receiptLiftsRunnable =
          t.oracleReceipt !== null && t.oracleReceipt.status === "pass" && !t.oracleReceipt.stale;
        assert.equal(t.runnable, receiptLiftsRunnable, `${t.module}.${t.name}`);
        assert.equal(t.blocked, true, `${t.module}.${t.name}`);
        assert.equal(t.planDraftable, Boolean(t.pipelineId));
      }
    }
  });

  it("keeps native execution unverified without an oracle receipt", () => {
    for (const t of matrix.tools) {
      if (t.kind === "native") {
        const receiptLiftsRunnable =
          t.oracleReceipt !== null && t.oracleReceipt.status === "pass" && !t.oracleReceipt.stale;
        assert.equal(t.runnable, receiptLiftsRunnable ? true : null, `${t.module}.${t.name}`);
        assert.equal(t.nativeCallable, true);
        assert.equal(t.blocked, false, `${t.module}.${t.name}`);
      }
    }
  });

  it("classifies every parameter-parity diff into a known category", () => {
    const known = new Set(["needs_review", "intentional-simplification"]);
    for (const t of matrix.tools) {
      if (t.paramParity) {
        assert.ok(known.has(t.paramParity.category), `${t.module}.${t.name} category`);
        const hasDiff =
          t.paramParity.pythonOnly.length + t.paramParity.tsOnly.length + t.paramParity.requiredMismatch.length;
        assert.ok(hasDiff > 0, `${t.module}.${t.name} non-empty diff`);
      }
    }
  });

  it("documents every intentional parameter simplification with a reason", () => {
    const documented = new Set(Object.keys(PARAM_PARITY_SIMPLIFICATIONS));
    const diffs = matrix.tools.filter((t) => t.paramParity !== null);
    assert.equal(diffs.length, 17, `expected the 17 documented parameter diffs, got ${diffs.length}`);
    for (const t of diffs) {
      const key = `${t.module}.${t.name}`;
      assert.equal(t.paramParity!.category, "intentional-simplification", `${key} category`);
      assert.ok(documented.has(key), `${key} missing from PARAM_PARITY_SIMPLIFICATIONS`);
      assert.ok((t.paramParity!.reason ?? "").length > 20, `${key} reason too short`);
    }
    // The map must not contain stale entries for tools that no longer differ.
    for (const key of documented) {
      assert.ok(
        matrix.tools.some((t) => `${t.module}.${t.name}` === key && t.paramParity !== null),
        `${key} is documented but no longer has a parameter diff`,
      );
    }
  });

  it("never treats static test references as execution validation", () => {
    // Only a recorded oracle receipt may lift `validated`; a `runBiomniTool("...")`
    // text reference (or a mock/error test) never can.
    for (const tool of matrix.tools) {
      assert.equal(tool.testReferenced, tool.testReferenceFiles.length > 0);
      for (const file of tool.testReferenceFiles) {
        const text = readFileSync(join(process.cwd(), file), "utf8");
        const names = [...text.matchAll(/runBiomniTool\(\s*"([a-zA-Z_][a-zA-Z0-9_]*)"\s*,/g)].map((match) => match[1]);
        assert.ok(names.includes(tool.name), `${file} contains reference`);
      }
      if (tool.oracleReceipt === null) {
        assert.equal(tool.validated, false, `${tool.module}.${tool.name} has no oracle receipt`);
      }
    }
  });

  it("only validated receipts with exact parity and fresh hashes lift validation", () => {
    for (const tool of matrix.tools) {
      if (!tool.validated) continue;
      assert.ok(tool.oracleReceipt, `${tool.module}.${tool.name} validated without a receipt`);
      assert.equal(tool.oracleReceipt!.status, "pass", `${tool.module}.${tool.name}`);
      assert.equal(tool.oracleReceipt!.stale, false, `${tool.module}.${tool.name} stale receipt`);
      assert.equal(tool.oracleReceipt!.executed, true, `${tool.module}.${tool.name} fail-closed only`);
      assert.equal(tool.oracleReceipt!.cases > 0, true, `${tool.module}.${tool.name} empty receipt`);
      // Two evidence classes, never merged: mirror parity has exact modes; an
      // upstream-direct tool has NO parity (null) by definition.
      if (tool.oracleReceipt!.validationKind === "upstream-direct") {
        assert.equal(
          tool.oracleReceipt!.parityModes.includes("exact"),
          false,
          `${tool.module}.${tool.name} upstream-direct must not claim exact parity`,
        );
      } else {
        assert.equal(tool.oracleReceipt!.validationKind, "mirror-parity", `${tool.module}.${tool.name} kind`);
        assert.ok(
          tool.oracleReceipt!.parityModes.includes("exact") &&
            tool.oracleReceipt!.parityModes.every((mode) => mode === "exact" || mode === "raises"),
          `${tool.module}.${tool.name} validated without an executed exact case: ${tool.oracleReceipt!.parityModes.join(",")}`,
        );
      }
      assert.equal(tool.runnable, true, `${tool.module}.${tool.name} validated but not runnable`);
    }
    // Same-error fail-closed pairs are runnable evidence only: they must never be
    // reported as validated, even though the parity case itself passed.
    for (const tool of matrix.tools) {
      if (tool.oracleReceipt && tool.oracleReceipt.executed === false) {
        assert.equal(tool.validated, false, `${tool.module}.${tool.name} fail-closed but validated`);
      }
    }
    // Summary must stay consistent with the per-tool flags (no hand-written counts).
    assert.equal(matrix.summary.validated, matrix.tools.filter((t) => t.validated).length);
    assert.equal(matrix.summary.runnable, matrix.tools.filter((t) => t.runnable).length);
    // 37 = 27 + 10: the summary must never collapse the two evidence classes.
    assert.equal(
      matrix.summary.validatedMirrorParity + matrix.summary.validatedUpstreamDirect,
      matrix.summary.validated,
    );
    assert.equal(
      matrix.summary.validatedMirrorParity,
      matrix.tools.filter((t) => t.validated && t.oracleReceipt!.validationKind === "mirror-parity").length,
    );
  });

  it("never validates a tool whose exact case evidence has disappeared", () => {
    // QA Round 5 mutation D: retraction works by *seeing* a bad case, so deleting the
    // evidence used to read as "nothing against it" and left validated=true. A validated
    // row must therefore still hold at least one per-case `exact` record — the receipt's
    // own `parityModes` string is not enough, because deleting the case leaves it intact.
    const receipts = JSON.parse(
      readFileSync(join(process.cwd(), "data", "biomni-tools", "tool-oracle-receipts.json"), "utf8"),
    ) as { cases?: { tool: string; parity: string | null; caseSource?: string; status?: string }[] };
    const exactByTool = new Map<string, number>();
    const upstreamByTool = new Map<string, number>();
    for (const c of receipts.cases ?? []) {
      if (c.status !== "pass") continue;
      if (c.parity === "exact") exactByTool.set(c.tool, (exactByTool.get(c.tool) ?? 0) + 1);
      if (c.caseSource === "upstream" && (c.parity ?? null) === null) {
        upstreamByTool.set(c.tool, (upstreamByTool.get(c.tool) ?? 0) + 1);
      }
    }
    for (const tool of matrix.tools) {
      if (!tool.validated) continue;
      const key = `${tool.module}.${tool.name}`;
      if (tool.oracleReceipt!.validationKind === "upstream-direct") {
        assert.ok((upstreamByTool.get(key) ?? 0) > 0, `${key} upstream-direct with no direct case record`);
      } else {
        assert.ok((exactByTool.get(key) ?? 0) > 0, `${key} validated with no exact case record`);
      }
    }
  });

  it("never validates a tool whose exact case evidence has disappeared", () => {
    // QA Round 5 mutation D: retraction works by *seeing* a bad case, so deleting the
    // evidence used to read as "nothing against it" and left validated=true. A validated
    // row must therefore still hold at least one per-case `exact` record — the receipt's
    // own `parityModes` string is not enough, because deleting the case leaves it intact.
    const receipts = JSON.parse(
      readFileSync(join(process.cwd(), "data", "biomni-tools", "tool-oracle-receipts.json"), "utf8"),
    ) as { cases?: { tool: string; parity: string }[] };
    const exactByTool = new Map<string, number>();
    for (const c of receipts.cases ?? []) {
      if (c.parity === "exact") exactByTool.set(c.tool, (exactByTool.get(c.tool) ?? 0) + 1);
    }
    for (const tool of matrix.tools) {
      if (!tool.validated) continue;
      const key = `${tool.module}.${tool.name}`;
      assert.ok((exactByTool.get(key) ?? 0) > 0, `${key} validated with no exact case record`);
    }
  });

  it("locks the inventory version hash the matrix was built from", () => {
    const inventory = JSON.parse(
      readFileSync(join(process.cwd(), "data", "biomni-tools", "inventory.json"), "utf8"),
    ) as { sources: { source: { label: string; versionHash: string } }[] };
    const src = inventory.sources.find((s) => s.source.label === "upstream/biomni");
    assert.ok(src, "inventory upstream source present");
    assert.equal(matrix.summary.inventoryVersionHash, src.source.versionHash);
  });

  it("never validates tools whose offline mirror is matrix_coverage=partial", () => {
    const offline = readFileSync(
      join(process.cwd(), "services", "biomni-worker", "offline_tools.py"),
      "utf8",
    );
    const partial = new Set<string>();
    for (const match of offline.matchAll(
      /\{\s*"name":\s*"([^"]+)",\s*"upstream_module":\s*"biomni\.tool\.([^"]+)",\s*"parity":\s*"[^"]*",\s*"matrix_coverage":\s*"([^"]*)"/g,
    )) {
      if (match[3] === "partial") partial.add(`${match[2]}.${match[1]}`);
    }
    assert.ok(partial.size >= 8, `expected offline partial mirrors, got ${partial.size}`);
    for (const tool of matrix.tools) {
      const key = `${tool.module}.${tool.name}`;
      if (!partial.has(key)) continue;
      assert.equal(tool.validated, false, `${key} is offline partial but matrix.validated=true`);
      if (tool.oracleReceipt) {
        assert.equal(
          tool.oracleReceipt.validated,
          false,
          `${key} is offline partial but oracleReceipt.validated=true`,
        );
      }
    }
  });
});
