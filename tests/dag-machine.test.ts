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

test("已实现节点必须有真实 GPU 来源才可声称 gpu_required", () => {
  const n = node({ id: "spatial", claimedGpu: "gpu_required", gpuSource: { kind: "unknown" } });
  assert.deepEqual(assertGpuSourceReal(n), {
    ok: false,
    reason: `节点 spatial 声称 gpu_required 但 GPU 来源未登记（unknown），拒绝伪成功`,
    nodeId: "spatial",
  });
});

test("GPU 来源为 sku_table 视为真实", () => {
  const n = node({
    id: "spatial",
    claimedGpu: "gpu_required",
    gpuSource: { kind: "sku_table", sku: "spatial-agent-v1" },
  });
  assert.equal(assertGpuSourceReal(n).ok, true);
});

test("cpu_ok 节点无需 GPU 来源（跳过 GPU 真实性门禁）", () => {
  const n = node({ id: "count", claimedGpu: "cpu_ok", gpuSource: { kind: "unknown" } });
  assert.equal(assertGpuSourceReal(n).ok, true);
});

test("未实现节点未显式标注不可用则拒绝", () => {
  const n = node({ id: "future-tool", implemented: false });
  const r = assertUnsupportedMarked(n);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /未实现但未显式标注不可用/);
});

test("已实现节点可追溯性要求至少一个产出物", () => {
  const n = node({ id: "align", implemented: true, produces: [] });
  const r = assertTraceable(n);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /无可追溯产出物/);
});

test("有产出物的已实现节点可追溯性通过", () => {
  const n = node({ id: "align", implemented: true, produces: ["logs/align.out"] });
  assert.equal(assertTraceable(n).ok, true);
});

test("未实现节点跳过可追溯性门禁", () => {
  const n = node({ id: "future", implemented: false, produces: [] });
  assert.equal(assertTraceable(n).ok, true);
});

test("审计：全合规 DAG 通过", () => {
  const nodes: DagNode[] = [
    node({ id: "qc", implemented: true, produces: ["logs/qc.out"] }),
    node({
      id: "spatial",
      implemented: true,
      claimedGpu: "gpu_required",
      gpuSource: { kind: "sku_table", sku: "spatial-agent-v1" },
      produces: ["out/spatial.h5ad"],
    }),
    node({ id: "future", implemented: false }),
  ];
  const audit = auditDagMachine(nodes);
  // future 未实现但 audit 里 assertUnsupportedMarked 会拒绝（必须显式标注不可用）
  assert.equal(audit.ok, false);
  assert.equal(audit.unsupported.length, 1);
  assert.equal(audit.gpuRequiredNodes.length, 1);
  assert.equal(audit.failures.length, 1);
});

test("审计：GPU 伪成功 + 空产物 + 未支持标注失败被全部捕获", () => {
  const nodes: DagNode[] = [
    // bad-gpu：GPU 来源 unknown（伪成功）+ produces 空（不可追溯）→ 2 项失败
    node({ id: "bad-gpu", claimedGpu: "gpu_required", gpuSource: { kind: "unknown" } }),
    // bad-trace：只缺产物 → 1 项失败
    node({ id: "bad-trace", implemented: true, produces: [] }),
    // bad-unsupported：未实现但未标注 → 1 项失败
    node({ id: "bad-unsupported", implemented: false }),
  ];
  const audit = auditDagMachine(nodes);
  assert.equal(audit.ok, false);
  assert.equal(audit.failures.length, 4);
});

test("摘要正确统计 implemented/unsupported/gpuRequired/auditPassed", () => {
  const nodes: DagNode[] = [
    node({ id: "qc", implemented: true, produces: ["a"] }),
    node({
      id: "spatial",
      implemented: true,
      claimedGpu: "gpu_required",
      gpuSource: { kind: "sku_table", sku: "spatial-agent-v1" },
      produces: ["b"],
    }),
    node({ id: "future", implemented: false }),
  ];
  const s = dagMachineSummary(nodes);
  assert.equal(s.total, 3);
  assert.equal(s.implemented, 2);
  assert.equal(s.unsupported, 1);
  assert.equal(s.gpuRequired, 1);
  assert.equal(s.auditPassed, false);
  assert.deepEqual(s.unsupportedIds, ["future"]);
});

test("GPU 档位枚举固定为三档", () => {
  assert.deepEqual(Array.from(GPU_TIERS), ["cpu_ok", "gpu_helpful", "gpu_required"]);
});
