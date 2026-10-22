import { test } from "node:test";
import assert from "node:assert/strict";

import {
  auditDagMachine,
  assertGpuSourceReal,
  assertTraceable,
  assertUnsupportedMarked,
  dagMachineSummary,
  GPU_TIERS,
  type DagNode,
  type SkuTierLookup,
  type RuntimeEnvTierLookup,
} from "@/lib/workbench/dag-machine";

function node(partial: Partial<DagNode> & { id: string }): DagNode {
  return {
    label: partial.id,
    claimedGpu: "cpu_ok",
    gpuSource: { kind: "unknown" },
    produces: [],
    implemented: true,
    ...partial,
  };
}

// 真实 SKU 档位映射 fixture（模拟 SKU_GPU_TIER）
const SKU_TIER: Record<string, "cpu_ok" | "gpu_helpful" | "gpu_required"> = {
  "spatial-agent-v1": "gpu_helpful",
  "sc-foundation-v1": "gpu_required",
  "scrna-seq-v1": "cpu_ok",
};
const skuTier: SkuTierLookup = (sku) => SKU_TIER[sku];
const runtimeEnvTier: RuntimeEnvTierLookup = (service) => (service === "cuda-runtime" ? "gpu_required" : undefined);
const lookup = { skuTier, runtimeEnvTier };

test("已实现节点必须有真实 GPU 来源才可声称 gpu_required", () => {
  const n = node({ id: "spatial", claimedGpu: "gpu_required", gpuSource: { kind: "unknown" } });
  assert.deepEqual(assertGpuSourceReal(n, lookup), {
    ok: false,
    reason: `节点 spatial 声称 gpu_required 但 GPU 来源未登记（unknown），拒绝伪成功`,
    nodeId: "spatial",
  });
});

test("GPU 来源为 sku_table 且档位相符视为真实", () => {
  const n = node({
    id: "foundation",
    claimedGpu: "gpu_required",
    gpuSource: { kind: "sku_table", sku: "sc-foundation-v1" },
  });
  assert.equal(assertGpuSourceReal(n, lookup).ok, true);
});

test("不存在的 SKU → 拒绝（阻断回归）", () => {
  const n = node({
    id: "x",
    claimedGpu: "gpu_required",
    gpuSource: { kind: "sku_table", sku: "does-not-exist" },
  });
  const r = assertGpuSourceReal(n, lookup);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /不存在于真实档位映射/);
});

test("SKU 档位低于声称档位 → 拒绝（阻断回归）", () => {
  // spatial-agent-v1 真实档位是 gpu_helpful，却声称 gpu_required
  const n = node({
    id: "spatial",
    claimedGpu: "gpu_required",
    gpuSource: { kind: "sku_table", sku: "spatial-agent-v1" },
  });
  const r = assertGpuSourceReal(n, lookup);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /档位不符/);
});

test("sku_table 来源但未注入查询 → 拒绝（fail-closed）", () => {
  const n = node({
    id: "x",
    claimedGpu: "gpu_required",
    gpuSource: { kind: "sku_table", sku: "sc-foundation-v1" },
  });
  const r = assertGpuSourceReal(n); // 不传 lookup
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /未注入真实 SKU 档位查询/);
});

test("runtime_env 来源申报档位相符视为真实", () => {
  const n = node({
    id: "gpu",
    claimedGpu: "gpu_required",
    gpuSource: { kind: "runtime_env", service: "cuda-runtime" },
  });
  assert.equal(assertGpuSourceReal(n, lookup).ok, true);
});

test("cpu_ok 节点无需 GPU 来源（跳过 GPU 真实性门禁）", () => {
  const n = node({ id: "count", claimedGpu: "cpu_ok", gpuSource: { kind: "unknown" } });
  assert.equal(assertGpuSourceReal(n, lookup).ok, true);
});

test("未实现节点未显式标注不可用则拒绝", () => {
  const n = node({ id: "future-tool", implemented: false });
  const r = assertUnsupportedMarked(n);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /未实现但未显式标注不可用/);
});

test("未实现但显式 unavailable=true 是合法状态（阻断回归）", () => {
  const n = node({ id: "future-tool", implemented: false, unavailable: true });
  assert.equal(assertUnsupportedMarked(n).ok, true);
});

test("已实现节点可追溯性要求至少一个真实产出物", () => {
  const n = node({ id: "align", implemented: true, produces: [] });
  const r = assertTraceable(n);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /无可追溯产出物/);
});

test("produces 含空字符串占位 → 拒绝（阻断回归）", () => {
  const n = node({ id: "align", implemented: true, produces: [""] });
  const r = assertTraceable(n);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /无可追溯产出物/);
});

test("有真实产出物的已实现节点可追溯性通过", () => {
  const n = node({ id: "align", implemented: true, produces: ["logs/align.out"] });
  assert.equal(assertTraceable(n).ok, true);
});

test("未实现节点跳过可追溯性门禁", () => {
  const n = node({ id: "future", implemented: false, unavailable: true, produces: [] });
  assert.equal(assertTraceable(n).ok, true);
});

test("审计：全合规 DAG 通过", () => {
  const nodes: DagNode[] = [
    node({ id: "qc", implemented: true, produces: ["logs/qc.out"] }),
    node({
      id: "foundation",
      implemented: true,
      claimedGpu: "gpu_required",
      gpuSource: { kind: "sku_table", sku: "sc-foundation-v1" },
      produces: ["out/foundation.h5ad"],
    }),
    node({ id: "future", implemented: false, unavailable: true }),
  ];
  const audit = auditDagMachine(nodes, lookup);
  assert.equal(audit.ok, true);
  assert.equal(audit.unsupported.length, 1);
  assert.equal(audit.gpuRequiredNodes.length, 1);
  assert.equal(audit.failures.length, 0);
});

test("审计：GPU 伪成功 + 空产物 + 未支持标注失败被全部捕获", () => {
  const nodes: DagNode[] = [
    // bad-gpu：GPU 来源 unknown（伪成功）+ produces 空（不可追溯）→ 2 项失败
    node({ id: "bad-gpu", claimedGpu: "gpu_required", gpuSource: { kind: "unknown" } }),
    // bad-sku：SKU 不存在 → 1 项失败
    node({ id: "bad-sku", claimedGpu: "gpu_required", gpuSource: { kind: "sku_table", sku: "nope" } }),
    // bad-trace：只缺产物 → 1 项失败
    node({ id: "bad-trace", implemented: true, produces: [] }),
    // bad-unsupported：未实现但未标注 → 1 项失败
    node({ id: "bad-unsupported", implemented: false }),
  ];
  const audit = auditDagMachine(nodes, lookup);
  assert.equal(audit.ok, false);
  assert.equal(audit.failures.length, 6);
});

test("摘要正确统计 implemented/unsupported/gpuRequired/auditPassed", () => {
  const nodes: DagNode[] = [
    node({ id: "qc", implemented: true, produces: ["a"] }),
    node({
      id: "foundation",
      implemented: true,
      claimedGpu: "gpu_required",
      gpuSource: { kind: "sku_table", sku: "sc-foundation-v1" },
      produces: ["b"],
    }),
    node({ id: "future", implemented: false, unavailable: true }),
  ];
  const s = dagMachineSummary(nodes, lookup);
  assert.equal(s.total, 3);
  assert.equal(s.implemented, 2);
  assert.equal(s.unsupported, 1);
  assert.equal(s.gpuRequired, 1);
  assert.equal(s.auditPassed, true);
  assert.deepEqual(s.unsupportedIds, ["future"]);
});

test("GPU 档位枚举固定为三档", () => {
  assert.deepEqual(Array.from(GPU_TIERS), ["cpu_ok", "gpu_helpful", "gpu_required"]);
});
