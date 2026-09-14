import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyZhishengQuery } from "../src/lib/agent/classify";

describe("classifyZhishengQuery", () => {
  it("routes wallet questions", () => {
    assert.equal(classifyZhishengQuery("查看积分余额"), "wallet");
  });

  it("does not treat 单细胞 RNA-Seq as bulk RNA-Seq", () => {
    assert.equal(classifyZhishengQuery("帮我做单细胞 RNA-Seq"), "biomaster");
  });

  it("keeps bulk RNA-Seq as the counts-in pipeline", () => {
    assert.equal(classifyZhishengQuery("帮我做 bulk RNA-seq 差异分析"), "rnaseq");
  });

  it("routes plot requests", () => {
    assert.equal(classifyZhishengQuery("画一张火山图"), "plot");
  });

  it("routes ChIP-seq to BioMaster multi-agent", () => {
    assert.equal(classifyZhishengQuery("规划 ChIP-seq peak calling"), "biomaster");
  });

  it("keeps human genetics WGS closed", () => {
    assert.equal(classifyZhishengQuery("做人源全基因组 WGS"), "coming_soon");
  });

  it("routes BioMaster by name", () => {
    assert.equal(classifyZhishengQuery("用 BioMaster 规划 ChIP-seq"), "biomaster");
  });
});
