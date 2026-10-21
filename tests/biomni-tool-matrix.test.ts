import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BIOMNI_TOOLS } from "../src/lib/agent/biomni/registry";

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
    validated: number;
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
    runnable: boolean;
    validated: boolean;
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
  }[];
};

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
    assert.equal(s.registryTools, BIOMNI_TOOLS.length);
  });

  it("mirrors every registry tool as registered and discoverable", () => {
    const byKey = new Map(matrix.tools.map((t) => [`${t.module}\u0000${t.name}`, t]));
    for (const reg of BIOMNI_TOOLS) {
      const row = byKey.get(`${reg.module}\u0000${reg.name}`);
      assert.ok(row, `matrix missing registry tool ${reg.module}.${reg.name}`);
      assert.equal(row.registered, true);
      assert.equal(row.discoverable, true);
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

  it("never marks a routed tool runnable without a target SKU", () => {
    for (const t of matrix.tools) {
      if (t.kind === "routed") {
        assert.equal(t.runnable, Boolean(t.pipelineId), `${t.module}.${t.name}`);
        assert.equal(t.blocked, !t.pipelineId, `${t.module}.${t.name}`);
      }
    }
  });

  it("native tools are runnable (callable entry point) regardless of network", () => {
    for (const t of matrix.tools) {
      if (t.kind === "native") {
        assert.equal(t.runnable, true, `${t.module}.${t.name}`);
        assert.equal(t.blocked, false, `${t.module}.${t.name}`);
      }
    }
  });

  it("classifies every parameter-parity diff into a known category", () => {
    const known = new Set(["native-rest-wrapper", "native-behavior-tweak", "routing-contract"]);
    for (const t of matrix.tools) {
      if (t.paramParity) {
        assert.ok(known.has(t.paramParity.category), `${t.module}.${t.name} category`);
        const hasDiff =
          t.paramParity.pythonOnly.length + t.paramParity.tsOnly.length + t.paramParity.requiredMismatch.length;
        assert.ok(hasDiff > 0, `${t.module}.${t.name} non-empty diff`);
      }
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
});
