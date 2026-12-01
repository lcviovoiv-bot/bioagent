/**
 * 66 hpcToolId canonical registry — the acceptance red line.
 *
 * The symmetric difference against the frozen upstream enumeration must be 0, and
 * it is asserted in both directions *with the offending ids named*, because a bare
 * `assert.equal(a.length, b.length)` passes on a one-for-one swap.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  HPC_TOOL_CATALOG,
  HPC_TOOL_CATEGORIES,
  HPC_TOOL_ID_PATTERN,
  canonicalHpcToolId,
  findHpcToolsByDisplayName,
  getHpcTool,
  hpcCatalogCounts,
  hpcToolSeedPrompt,
  hpcToolsByCategory,
  isCanonicalHpcToolId,
  isHpcToolReachable,
  reachableHpcTools,
} from "../../src/lib/hpc/tool-catalog";

type Snapshot = {
  _meta: { count: number; captured_at: string };
  tools: Record<string, { name: string; availability: string }>;
};

const snapshot = JSON.parse(
  readFileSync(fileURLToPath(new URL("./fixtures/ui-hpc-tools-20261201.json", import.meta.url)), "utf8"),
) as Snapshot;

describe("hpc tool catalog: canonical identity", () => {
  it("registers exactly 68 tools", () => {
    assert.equal(HPC_TOOL_CATALOG.length, 68);
    assert.equal(snapshot._meta.count, 68);
  });

  it("symmetric difference against the upstream snapshot is 0 (both directions)", () => {
    const ours = new Set(HPC_TOOL_CATALOG.map((tool) => tool.id));
    const theirs = new Set(Object.keys(snapshot.tools));

    const missing = [...theirs].filter((id) => !ours.has(id));
    const extra = [...ours].filter((id) => !theirs.has(id));

    assert.deepEqual(missing, [], `目录缺少上游的 hpcToolId：${missing.join(", ")}`);
    assert.deepEqual(extra, [], `目录出现了上游没有的 hpcToolId：${extra.join(", ")}`);
  });

  it("ids are unique, lowercase ASCII and slug-shaped", () => {
    const seen = new Set<string>();
    for (const tool of HPC_TOOL_CATALOG) {
      assert.match(tool.id, HPC_TOOL_ID_PATTERN, `非法 hpcToolId：${tool.id}`);
      assert.equal(seen.has(tool.id), false, `hpcToolId 重复：${tool.id}`);
      seen.add(tool.id);
      assert.equal(tool.id, tool.id.toLowerCase());
      assert.equal(tool.toolType, "hpc");
      assert.equal(tool.isHpcAccelerated, true);
    }
    // Some upstream labels are the id verbatim (`hifiasm`, `spades`). That is fine —
    // the rule is that the *key* is never a label the user typed, not that the two
    // strings must always differ.
    assert.ok(HPC_TOOL_CATALOG.some((tool) => tool.id === tool.displayName));
  });

  it("every row's availability and display name match the snapshot byte-for-byte", () => {
    for (const tool of HPC_TOOL_CATALOG) {
      const upstream = snapshot.tools[tool.id];
      assert.ok(upstream, `快照里没有 ${tool.id}`);
      assert.equal(tool.availability, upstream.availability, `${tool.id} 的 availability 与上游不一致`);
      assert.equal(tool.displayName, upstream.name, `${tool.id} 的显示名与上游不一致`);
    }
  });

  it("availability defaults to ga and the two dev tools are the upstream pair", () => {
    const counts = hpcCatalogCounts();
    assert.deepEqual(counts.byAvailability, { ga: 61, dev: 2, dev_and_prod: 5 });
    const dev = HPC_TOOL_CATALOG.filter((tool) => tool.availability === "dev").map((tool) => tool.id);
    assert.deepEqual(dev.sort(), ["gnina", "opengerminal"]);
  });

  it("categories cover every row exactly once, in upstream order", () => {
    const byCategory = hpcToolsByCategory();
    assert.deepEqual(Object.keys(byCategory), [...HPC_TOOL_CATEGORIES]);
    const expected: Record<string, number> = {
      "Image Analysis": 3,
      "Structure Prediction": 19,
      "Drug Discovery": 11,
      Assembly: 11,
      Alignment: 4,
      "Variant Calling": 7,
      Transcriptomics: 3,
      Annotation: 5,
      Search: 2,
      "Single Cell": 3,
    };
    let total = 0;
    for (const category of HPC_TOOL_CATEGORIES) {
      assert.equal(byCategory[category].length, expected[category], `${category} 的数量不对`);
      total += byCategory[category].length;
    }
    assert.equal(total, 68);
  });
});

describe("hpc tool catalog: id resolution", () => {
  it("accepts canonical ids, case-insensitively and trimmed", () => {
    assert.equal(canonicalHpcToolId("boltz-2"), "boltz-2");
    assert.equal(canonicalHpcToolId("  BOLTZ-2  "), "boltz-2");
    assert.equal(canonicalHpcToolId("alphafold-v2"), "alphafold-v2");
  });

  it("resolves the two brief spellings that differ from upstream, without storing them", () => {
    // The brief says openfold-3 / reinvent-4; the evidence says openfold3 / reinvent4.
    assert.equal(canonicalHpcToolId("openfold-3"), "openfold3");
    assert.equal(canonicalHpcToolId("reinvent-4"), "reinvent4");
    assert.equal(isCanonicalHpcToolId("openfold-3"), false, "别名不是 canonical，不能落库");
    assert.equal(isCanonicalHpcToolId("openfold3"), true);
  });

  it("refuses display names, unknown ids and non-strings", () => {
    assert.equal(canonicalHpcToolId("AlphaFold"), null);
    assert.equal(canonicalHpcToolId("AlphaFold2"), null);
    assert.equal(canonicalHpcToolId("not-a-tool"), null);
    assert.equal(canonicalHpcToolId(""), null);
    assert.equal(canonicalHpcToolId(null), null);
    assert.equal(canonicalHpcToolId(42), null);
    assert.equal(getHpcTool("AlphaFold"), undefined);
    // "Boltz-2" lowercases onto the id, so it resolves — that is id matching, not
    // label matching. The lookup that must NOT do this is `findHpcToolsByDisplayName`.
    assert.equal(canonicalHpcToolId("Boltz-2"), "boltz-2");
  });

  it("looks display names up without collapsing an ambiguous label", () => {
    assert.deepEqual(
      findHpcToolsByDisplayName("AlphaFold").map((tool) => tool.id),
      ["alphafold-v2"],
    );
    // GROMACS legitimately resolves to two rows: a caller must refuse, not pick one.
    assert.deepEqual(
      findHpcToolsByDisplayName("  gromacs (gpu) ").map((tool) => tool.id),
      ["gromacs-gpu"],
    );
    assert.deepEqual(findHpcToolsByDisplayName("no such label"), []);
  });
});

describe("hpc tool catalog: reachability", () => {
  it("hides dev tools in production and GPU tools without gpu_access", () => {
    const productionNoGpu = { environment: "production" as const, gpuAccess: false };
    assert.equal(isHpcToolReachable(getHpcTool("gnina")!, productionNoGpu), false);
    assert.equal(isHpcToolReachable(getHpcTool("opengerminal")!, productionNoGpu), false);
    assert.equal(isHpcToolReachable(getHpcTool("gromacs-gpu")!, productionNoGpu), false);
    assert.equal(isHpcToolReachable(getHpcTool("gromacs-cpu")!, productionNoGpu), true);
    assert.equal(isHpcToolReachable(getHpcTool("alphafold-v2")!, productionNoGpu), false);
    // foldseek is CPU-class, so it survives the missing accelerator.
    assert.equal(isHpcToolReachable(getHpcTool("foldseek")!, productionNoGpu), true);
    assert.equal(isHpcToolReachable(getHpcTool("star")!, productionNoGpu), true);
  });

  it("a GPU entitlement does not resurrect a dev tool in production", () => {
    const productionGpu = { environment: "production" as const, gpuAccess: true };
    assert.equal(isHpcToolReachable(getHpcTool("gnina")!, productionGpu), false);
    assert.equal(isHpcToolReachable(getHpcTool("opengerminal")!, productionGpu), false);
    // GROMACS graduated to GA on 2026-12-01, so GPU entitlement makes gromacs-gpu reachable in production.
    assert.equal(isHpcToolReachable(getHpcTool("gromacs-gpu")!, productionGpu), true);
    assert.equal(isHpcToolReachable(getHpcTool("nanocaller")!, productionGpu), true);
  });

  it("development sees everything, and the reachable subsets stay nested", () => {
    const dev = reachableHpcTools({ environment: "development", gpuAccess: true });
    const prodGpu = reachableHpcTools({ environment: "production", gpuAccess: true });
    const devNoGpu = reachableHpcTools({ environment: "development", gpuAccess: false });
    const prodNoGpu = reachableHpcTools({ environment: "production", gpuAccess: false });
    assert.equal(dev.length, 68);
    // The 2 dev-only tools (gnina, opengerminal) are GPU-only, so prodGpu < dev and prodNoGpu <= devNoGpu.
    assert.equal(prodGpu.length, 66);
    assert.ok(devNoGpu.length < dev.length);
    assert.ok(prodNoGpu.length <= devNoGpu.length);
    for (const tool of prodNoGpu) {
      assert.ok(devNoGpu.some((other) => other.id === tool.id), `${tool.id} 不在嵌套集合内`);
    }
    for (const tool of prodGpu) {
      assert.ok(dev.some((other) => other.id === tool.id), `${tool.id} 不在嵌套集合内`);
    }
  });
});

describe("hpc tool catalog: seed prompt (no submission form)", () => {
  it("names the canonical id and asks for /mnt/results/ paths", () => {
    const prompt = hpcToolSeedPrompt("boltz-2", { subject: "EGFR 与抑制剂", goal: "预测复合物结构" });
    assert.match(prompt, /boltz-2/);
    assert.match(prompt, /Boltz-2/);
    assert.match(prompt, /EGFR 与抑制剂/);
    assert.match(prompt, /\/mnt\/results\//);
  });

  it("asks which inputs are needed when none are given", () => {
    const prompt = hpcToolSeedPrompt("chai-1");
    assert.match(prompt, /需要哪些输入/);
    assert.doesNotMatch(prompt, /已有输入文件/);
  });

  it("lists the inputs verbatim when they are given", () => {
    const prompt = hpcToolSeedPrompt("openmm-gpu", { inputs: ["complex.pdb", "ligand.sdf"] });
    assert.match(prompt, /已有输入文件：complex\.pdb、ligand\.sdf/);
  });

  it("throws on an unknown tool instead of writing a generic prompt", () => {
    assert.throws(() => hpcToolSeedPrompt("nonexistent-tool"), /unknown_hpc_tool_id/);
    assert.throws(() => hpcToolSeedPrompt("AlphaFold"), /unknown_hpc_tool_id/);
  });
});
