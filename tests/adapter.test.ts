import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAdapter } from "../src/lib/hpc/adapter";
import { getPipeline, PIPELINES } from "../src/lib/pipelines/catalog";
import { BIOMNI_PRICE_FEN } from "../src/lib/money";

describe("getAdapter", () => {
  it("refuses the retired legacy gateway instead of silently running local", () => {
    // 旧 gateway 通道已随 A1 隔离执行器下线（发布时强制 BIOMNI_RELEASE_RETIRE_LEGACY_GATEWAY=1）。
    // 守的不是「随便报个错」：必须显式拒绝，不能退回 local —— 那等于在没有隔离的
    // 执行器上跑一份本该隔离的任务，账与证据都对不上。
    assert.throws(() => getAdapter("biomni"), /biomni_gateway_removed/);
  });
});

describe("biomni pipeline catalog", () => {
  it("exposes biomni-v1 at the per-run list price", () => {
    assert.ok(PIPELINES.some((p) => p.id === "biomni-v1"));
    const p = getPipeline("biomni-v1");
    assert.equal(p.priceFen, BIOMNI_PRICE_FEN);
    assert.equal(p.priceMode, "per_run");
  });
});
