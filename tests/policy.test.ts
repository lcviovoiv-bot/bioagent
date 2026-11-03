import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { matchClosedOffering, routeZhishengQuery } from "../src/lib/agent/policy";

describe("closed offerings beat /rna/", () => {
  it("refuses 单细胞 RNA-seq instead of drafting bulk", () => {
    const route = routeZhishengQuery("帮我做单细胞 RNA-seq 差异分析");
    assert.equal(route.kind, "closed");
    if (route.kind === "closed") assert.equal(route.offering.id, "scrna-seq-v1");
  });

  it("still drafts bulk for bulk RNA-seq", () => {
    const route = routeZhishengQuery("帮我做 bulk RNA-seq 差异分析");
    assert.equal(route.kind, "rnaseq");
  });

  it("refuses human WGS and 96-core rental", () => {
    const wgs = matchClosedOffering("帮我跑人类全基因组重测序 WGS");
    assert.equal(wgs?.offering.id, "wgs-v1");
    const cores = matchClosedOffering("租用 96 核交互沙箱");
    assert.equal(cores?.offering.id, "sandbox-96");
  });
});
