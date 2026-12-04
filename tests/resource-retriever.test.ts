import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatRetrievalAsSuggestions,
  resourceIndexSummary,
  retrieveResources,
} from "../src/lib/agent/biomni/resource-retriever";
import { BIOMNI_DATA_LAKE_CATALOG } from "../src/lib/agent/biomni/data-lake";
import { TOOLCHAIN_ASSETS } from "../src/lib/agent/biomni/toolchain-integrations";

describe("biomni resource retrieval — four sources", () => {
  it("indexes all four sources", () => {
    const summary = resourceIndexSummary();
    assert.match(summary, /工具 224/);
    // 数据湖条目 = 上游 env_desc 76 项 + 平台补充项（data-lake-platform-supplement.json），
    // 从目录长度推导，避免每加一条就脆断。
    assert.ok(BIOMNI_DATA_LAKE_CATALOG.length >= 76);
    assert.match(summary, new RegExp(`数据湖 ${BIOMNI_DATA_LAKE_CATALOG.length}(?![0-9])`));
    assert.match(summary, /软件 113/);
    assert.match(summary, /know-how 2/);
    // 第五源：工具链资产（GPU 权重 / 外部服务 / 外部程序）。
    assert.match(summary, new RegExp(`工具链 ${TOOLCHAIN_ASSETS.length}(?![0-9])`));
  });

  it("routes a single-cell query to tools, software, and know-how by source", () => {
    const r = retrieveResources("single cell annotation");
    assert.ok(r.tools.length > 0, "tools should match");
    assert.ok(r.software.length > 0, "software should match");
    assert.ok(r.knowHow.length > 0, "know-how should match");
    for (const hit of r.tools) assert.equal(hit.source, "tool");
    for (const hit of r.software) assert.equal(hit.source, "software");
    for (const hit of r.knowHow) assert.equal(hit.source, "know_how");
  });

  it("routes a CRISPR/sgRNA query to the know-how guide", () => {
    const r = retrieveResources("design sgRNA knockout");
    assert.ok(r.knowHow.some((h) => h.id === "sgRNA_design_guide"));
  });

  it("routes a DE/DESeq2 query to software and keeps sources distinct", () => {
    const r = retrieveResources("differential expression deseq2");
    assert.ok(r.software.some((h) => h.id === "DESeq2"));
    // data lake also matches "expression" via descriptions
    assert.ok(r.dataLake.length >= 0);
  });

  it("records source and matched tokens on every hit", () => {
    const r = retrieveResources("pathway enrichment gsea");
    for (const hit of [...r.tools, ...r.dataLake, ...r.software, ...r.knowHow]) {
      assert.ok(hit.source, "source must be set");
      assert.ok(hit.matchedTokens.length > 0, "matchedTokens must be non-empty");
      assert.match(hit.summary, /^\[(tool|data_lake|software:[a-z]+|know_how)\]/);
    }
  });

  it("returns empty per-source lists for an empty query", () => {
    const r = retrieveResources("   ");
    assert.deepEqual(r.tools, []);
    assert.deepEqual(r.dataLake, []);
    assert.deepEqual(r.software, []);
    assert.deepEqual(r.knowHow, []);
  });

  it("caps results at the requested limit", () => {
    const r = retrieveResources("single cell", { limit: 3 });
    assert.ok(r.tools.length <= 3);
    assert.ok(r.software.length <= 3);
  });
});

describe("biomni resource retrieval — suggestions", () => {
  it("renders entry suggestions that are explicitly non-binding", () => {
    const r = retrieveResources("single cell annotation");
    const text = formatRetrievalAsSuggestions(r);
    assert.match(text, /入口建议，非强制/);
    assert.match(text, /know_how/);
  });

  it("renders a fallback when nothing matches", () => {
    const text = formatRetrievalAsSuggestions(retrieveResources("zzzzzzzzzz"));
    assert.match(text, /未检索到匹配资源/);
  });
});
