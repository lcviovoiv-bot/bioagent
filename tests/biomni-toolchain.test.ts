import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ALL_BIOAGENT_TOOLS,
  BIOAGENT_TOOLS,
  biomniCatalogDigest,
  biomniTool,
  runBiomniTool,
} from "../src/lib/agent/biomni/registry";
import {
  TOOLCHAIN_ASSETS,
  TOOLCHAIN_GROUP_MODULE,
  TOOLCHAIN_TOOLS,
  toolchainAsset,
  toolchainDigest,
  toolchainExecutor,
  toolchainMissing,
  toolchainToolName,
  toolchainUpstreamTool,
} from "../src/lib/agent/biomni/toolchain-integrations";
import { getPipeline } from "../src/lib/pipelines/catalog";
import { OFFICIAL_BIOMNI_TOOLS } from "../src/lib/agent/biomni/official-source";

/**
 * 用户点名的三组资产，逐字保留（含 DiffDock 与 Vina 拆成两条）。
 * 这张表就是“必须整合”的验收单：少一条即失败。
 */
const REQUIRED_BY_GROUP = {
  gpu_weights: [
    "UCE",
    "State",
    "Transcriptformer",
    "ESM",
    "scGPT",
    "ChatNT",
    "TxGNN",
    "nnU-Net",
    "DiffDock",
    "Vina",
  ],
  external_service: ["IMA 图谱", "Synapse", "Addgene", "ARCHS4", "Ensembl BioMart", "DDInter", "CellTypist 权重"],
  external_binary: ["MACS2", "HOMER", "Cell Ranger", "Bismark", "Juicer", "CNVkit", "ASCAT", "LUMPY", "SnpEff"],
} as const;

const ALL_REQUIRED = Object.values(REQUIRED_BY_GROUP).flat();

describe("biomni / toolchain integration is complete", () => {
  it("registers every named asset from all three groups", () => {
    assert.deepEqual(toolchainMissing(ALL_REQUIRED), []);
    for (const [group, names] of Object.entries(REQUIRED_BY_GROUP)) {
      for (const display of names) {
        const asset = TOOLCHAIN_ASSETS.find((a) => a.display === display);
        assert.ok(asset, `missing ${display}`);
        assert.equal(asset!.group, group, `${display} group`);
      }
    }
    assert.equal(TOOLCHAIN_ASSETS.length, ALL_REQUIRED.length);
  });

  it("exposes each asset as a uniquely named routed tool", () => {
    const names = TOOLCHAIN_TOOLS.map((t) => t.name);
    assert.equal(new Set(names).size, names.length);
    const registryNames = new Set(ALL_BIOAGENT_TOOLS().map((t) => t.name));
    for (const asset of TOOLCHAIN_ASSETS) {
      const name = toolchainToolName(asset);
      assert.equal(name.startsWith("chain_"), true, name);
      assert.equal(registryNames.has(name), true, `${name} not in ALL_BIOAGENT_TOOLS`);
      const tool = biomniTool(name);
      assert.ok(tool, `unresolvable ${name}`);
      assert.equal(tool!.kind, "routed", `${name} must route, never fake a local run`);
      assert.equal(tool!.module, TOOLCHAIN_GROUP_MODULE[asset.group]);
      assert.ok(tool!.summary.includes(asset.display === "IMA 图谱" ? "图谱" : ""), `${name} summary`);
    }
  });

  it("declares real runtime requirements instead of claiming network-only", () => {
    for (const tool of TOOLCHAIN_TOOLS) {
      assert.ok(tool.needs?.length, `${tool.name} needs`);
      assert.ok(tool.needs!.some((n) => n !== "network"), `${tool.name} must need more than network`);
    }
    for (const asset of TOOLCHAIN_ASSETS) {
      assert.ok(asset.requires.length > 0, `${asset.display} must name its weights/binary/service`);
    }
  });

  it("routes every asset to a pipeline SKU that actually exists", () => {
    for (const asset of TOOLCHAIN_ASSETS) {
      assert.doesNotThrow(() => getPipeline(asset.pipelineId), `${asset.display} -> ${asset.pipelineId}`);
    }
  });

  it("only claims an upstream implementation that is really registered", () => {
    const upstreamNames = new Set(BIOAGENT_TOOLS.map((t) => t.name));
    for (const asset of TOOLCHAIN_ASSETS) {
      if (!asset.upstreamTool) continue;
      assert.equal(upstreamNames.has(asset.upstreamTool), true, `${asset.display} -> ${asset.upstreamTool}`);
      assert.equal(toolchainUpstreamTool(asset.id), asset.upstreamTool);
    }
    // The two assets upstream really does not implement stay honestly marked.
    for (const display of ["scGPT", "Cell Ranger", "Bismark"]) {
      assert.equal(toolchainAsset(display)!.upstreamTool, null, display);
    }
  });

  it("keeps the upstream parity layer untouched", () => {
    // 224 upstream functions + 5 product-only dispatchers/helpers, and nothing
    // else: the toolchain layer must not leak into `BIOAGENT_TOOLS`.
    const PRODUCT_ONLY = new Set([
      "list_biomni_data_lake",
      "search_biomni_data_lake",
      "describe_biomni_data_lake_file",
      "list_official_biomni_tools",
      "run_biomni_tool",
    ]);
    const upstream = new Set(OFFICIAL_BIOMNI_TOOLS.map((t) => t.name));
    assert.equal(upstream.size, 224, "upstream function parity");
    for (const tool of BIOAGENT_TOOLS) {
      assert.ok(
        upstream.has(tool.name) || PRODUCT_ONLY.has(tool.name),
        `${tool.name} is neither upstream nor a product helper`,
      );
    }
    assert.equal(BIOAGENT_TOOLS.some((t) => t.name.startsWith("chain_")), false);
    assert.equal(ALL_BIOAGENT_TOOLS().length, BIOAGENT_TOOLS.length + TOOLCHAIN_TOOLS.length);
  });

  it("lists the whole toolchain in the system-prompt digest", () => {
    const digest = toolchainDigest();
    for (const display of ALL_REQUIRED) {
      assert.ok(digest.includes(display), `digest missing ${display}`);
    }
    const prompt = biomniCatalogDigest();
    assert.match(prompt, /已整合的工具链资产 26 项/);
    assert.match(prompt, /chain_macs2/);
    assert.match(prompt, /chain_cell_ranger/);
  });

  it("declares the real executor instead of implying the routed SKU runs it", () => {
    assert.equal(toolchainExecutor({ id: "uce", group: "gpu_weights" }), "a1_gpu");
    // Vina sits in the GPU group as the user listed it, but it is a binary.
    assert.equal(toolchainExecutor({ id: "vina", group: "gpu_weights" }), "hpc_binary");
    assert.equal(toolchainExecutor({ id: "cell_ranger", group: "external_binary" }), "hpc_binary");
    assert.equal(toolchainExecutor({ id: "ddinter", group: "external_service" }), "external_service");
    assert.match(biomniTool("chain_uce")!.summary, /执行侧：A1 GPU 沙箱/);
    assert.match(toolchainDigest(), /runner 均不包含资产本身/);
  });

  it("never fabricates a result for an asset it cannot run", async () => {
    const out = await runBiomniTool(
      "chain_macs2",
      JSON.stringify({ sample_files: ["tumor.bam"], control_files: ["input.bam"] }),
    );
    assert.match(out, /不能在对话中直接运行/);
    assert.doesNotMatch(out, /peak/i);
  });
});

describe("biomni / toolchain lookup", () => {
  it("resolves by registry name, slug, and display name", () => {
    assert.equal(toolchainAsset("chain_macs2")?.id, "macs2");
    assert.equal(toolchainAsset("macs2")?.id, "macs2");
    assert.equal(toolchainAsset("MACS2")?.id, "macs2");
    assert.equal(toolchainAsset("Cell Ranger")?.id, "cell_ranger");
    assert.equal(toolchainAsset("TxGNN")?.id, "txgnn");
    assert.equal(toolchainAsset("not-a-tool"), undefined);
  });
});
