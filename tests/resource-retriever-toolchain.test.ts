/**
 * 工具链资产（26 条 `chain_<slug>`）的**检索侧**可寻址性。
 *
 * 注册侧由 `tests/biomni-toolchain.test.ts` 锁定；这里只回答「模型能不能搜到」：
 * 用户口语句（"我想跑 Cell Ranger"、"做个甲基化比对"）必须命中对应注册名，
 * 且命中行要带出上游函数，模型才知道这条权重/程序由谁驱动。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatRetrievalAsSuggestions,
  resourceIndexSummary,
  retrieveResources,
} from "../src/lib/agent/biomni/resource-retriever";
import { TOOLCHAIN_ASSETS, toolchainAsset } from "../src/lib/agent/biomni/toolchain-integrations";

const topToolchainId = (query: string): string | undefined =>
  retrieveResources(query, { limit: 3 }).toolchain[0]?.id;

describe("toolchain retrieval — 26 条资产按名字可寻址", () => {
  it("reports the toolchain facet in the index summary", () => {
    assert.match(resourceIndexSummary(), /工具链 26/);
  });

  it("every asset is retrievable by its display name", () => {
    for (const asset of TOOLCHAIN_ASSETS) {
      const r = retrieveResources(asset.display, { limit: 5 });
      assert.ok(
        r.toolchain.some((hit) => hit.id === `chain_${asset.id}`),
        `${asset.display} must retrieve chain_${asset.id}, got: ${r.toolchain.map((h) => h.id).join(",")}`,
      );
    }
  });

  it("every asset is retrievable by its registered chain_<slug> name", () => {
    for (const asset of TOOLCHAIN_ASSETS) {
      const r = retrieveResources(`chain_${asset.id}`, { limit: 5 });
      assert.equal(r.toolchain[0]?.id, `chain_${asset.id}`);
    }
  });

  it("routes '我想跑 Cell Ranger' to chain_cell_ranger", () => {
    assert.equal(topToolchainId("我想跑 Cell Ranger"), "chain_cell_ranger");
  });

  it("routes 甲基化 queries to chain_bismark", () => {
    assert.equal(topToolchainId("甲基化"), "chain_bismark");
    // 无空格中文整句：靠工具链源里的汉字 n-gram 兜底，不能只靠切词。
    assert.equal(topToolchainId("做个甲基化比对"), "chain_bismark");
  });

  it("routes Chinese technical phrases to the matching binary", () => {
    assert.equal(topToolchainId("结构变异检测"), "chain_lumpy");
    assert.ok(["chain_ascat", "chain_cnvkit"].includes(topToolchainId("拷贝数") ?? ""));
  });

  it("surfaces the upstream function so the model knows what drives the asset", () => {
    const r = retrieveResources("get_uce_embeddings_scRNA", { limit: 3 });
    const hit = r.toolchain[0];
    assert.equal(hit.id, "chain_uce");
    assert.equal(hit.upstreamTool, "get_uce_embeddings_scRNA");
    assert.match(hit.summary, /上游函数：get_uce_embeddings_scRNA/);
  });

  it("says 唯一入口 for assets with no upstream function", () => {
    const r = retrieveResources("Bismark", { limit: 3 });
    const hit = r.toolchain.find((h) => h.id === "chain_bismark");
    assert.ok(hit);
    assert.equal(hit.upstreamTool, undefined);
    assert.match(hit.summary, /唯一入口/);
  });

  it("keeps the toolchain facet out of the four upstream sources", () => {
    const r = retrieveResources("Cell Ranger");
    for (const hit of r.tools) assert.equal(hit.source, "tool");
    for (const hit of r.toolchain) assert.equal(hit.source, "toolchain");
    // 上游 224 函数里没有 cellranger，命中不该被算进 tools。
    assert.equal(r.tools.some((hit) => hit.id.includes("cell_ranger")), false);
  });

  it("renders the toolchain facet as its own non-binding section", () => {
    const text = formatRetrievalAsSuggestions(retrieveResources("Cell Ranger"));
    assert.match(text, /工具链/);
    assert.match(text, /chain_cell_ranger/);
    assert.match(text, /入口建议，非强制/);
  });

  it("returns an empty toolchain list for an empty query", () => {
    assert.deepEqual(retrieveResources("   ").toolchain, []);
  });

  it("caps the toolchain facet at the requested limit", () => {
    assert.ok(retrieveResources("cell matrix genome alignment", { limit: 2 }).toolchain.length <= 2);
  });

  it("does not hijack unrelated queries", () => {
    assert.deepEqual(retrieveResources("differential expression deseq2").toolchain, []);
    assert.deepEqual(retrieveResources("zzzzzzzzzz").toolchain, []);
  });

  it("agrees with toolchainAsset() on the registry name", () => {
    const hit = retrieveResources("Cell Ranger").toolchain[0];
    assert.equal(toolchainAsset(hit.id)?.id, "cell_ranger");
  });
});
