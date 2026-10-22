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
  type GpuSource,
  type SkuTierLookup,
  type RuntimeEnvTierLookup,
  type ArtifactResolver,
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

// 可信 artifact 解析器 fixture：只「存在」qc 与 foundation 的产物。
const artifactResolver: ArtifactResolver = (id) => {
  if (id === "logs/qc.out") return { exists: true, owner: "u1", project: "p1", run: "r1", node: "qc" };
  if (id === "out/foundation.h5ad") return { exists: true, owner: "u1", project: "p1", run: "r1", node: "foundation" };
  return undefined;
};

// 服务端期望作用域：与 fixture resolver 返回的 owner/project/run 一致。
const scope = { owner: "u1", project: "p1", run: "r1" };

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

test("非法 claimedGpu 枚举值被拒绝（fail-closed，阻断回归）", () => {
  const n = node({
    id: "x",
    claimedGpu: "hacker" as unknown as GpuTier,
    gpuSource: { kind: "sku_table", sku: "spatial-agent-v1" },
  });
  const r = assertGpuSourceReal(n, lookup);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /不在合法枚举内/);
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

test("非空虚构产物被拒绝：resolver 解析不到（R186-1）", () => {
  const n = node({ id: "align", implemented: true, produces: ["artifact:does-not-exist"] });
  const r = assertTraceable(n, artifactResolver, scope);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /无法解析到真实 artifact/);
});

test("绑定到别的 node 的产物被拒绝（R186-1）", () => {
  // qc 节点却声称 produces 了 foundation 的产物（node 绑定不符）。
  const n = node({ id: "qc", implemented: true, produces: ["out/foundation.h5ad"] });
  const r = assertTraceable(n, artifactResolver, scope);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /绑定到别的节点/);
});

test("真实存在的产物 + node 绑定匹配 → 通过", () => {
  const n = node({ id: "qc", implemented: true, produces: ["logs/qc.out"] });
  assert.equal(assertTraceable(n, artifactResolver, scope).ok, true);
});

test("有 resolver 但缺期望作用域 → 拒绝（R186：不能退化成只比较 node）", () => {
  const n = node({ id: "qc", implemented: true, produces: ["logs/qc.out"] });
  const r = assertTraceable(n, artifactResolver);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /缺少期望作用域/);
});

test("审计注入 resolver 但缺期望作用域：虚构产物使 DAG 整体失败", () => {
  const nodes: DagNode[] = [
    node({ id: "qc", implemented: true, produces: ["artifact:does-not-exist"] }),
  ];
  // 有 resolver 无 scope：assertTraceable 会先报「缺少期望作用域」fail-closed。
  const audit = auditDagMachine(nodes, lookup, artifactResolver);
  assert.equal(audit.ok, false);
  assert.match(audit.failures.map((f) => f.reason).join("\n"), /缺少期望作用域/);
});

test("审计注入 resolver + scope：虚构产物使 DAG 整体失败", () => {
  const nodes: DagNode[] = [
    node({ id: "qc", implemented: true, produces: ["artifact:does-not-exist"] }),
  ];
  const audit = auditDagMachine(nodes, lookup, artifactResolver, scope);
  assert.equal(audit.ok, false);
  assert.equal(audit.failures.length, 1);
});

test("审计：全合规 DAG（注入 resolver + 期望作用域）通过", () => {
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
  const scope = { owner: "u1", project: "p1", run: "r1" };
  const audit = auditDagMachine(nodes, lookup, artifactResolver, scope);
  assert.equal(audit.ok, true);
  assert.equal(audit.unsupported.length, 1);
  assert.equal(audit.gpuRequiredNodes.length, 1);
  assert.equal(audit.failures.length, 0);
});

test("审计：省略 resolver 不得得到绿色通过（R186）", () => {
  const nodes: DagNode[] = [
    node({ id: "qc", implemented: true, produces: ["logs/qc.out"] }),
  ];
  // 已实现且有产物的节点，未注入 resolver → 真实可追溯验证失败。
  const audit = auditDagMachine(nodes, lookup);
  assert.equal(audit.ok, false);
  assert.equal(audit.failures.length, 1);
  assert.match(audit.failures[0].reason, /未注入可信 artifact 解析器/);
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
  const scope = { owner: "u1", project: "p1", run: "r1" };
  const s = dagMachineSummary(nodes, lookup, artifactResolver, scope);
  assert.equal(s.total, 3);
  assert.equal(s.implemented, 2);
  assert.equal(s.unsupported, 1);
  assert.equal(s.gpuRequired, 1);
  assert.equal(s.auditPassed, true);
  assert.deepEqual(s.unsupportedIds, ["future"]);
});

test("摘要：省略 resolver 时 auditPassed 必须为 false（R186，不得伪造绿色）", () => {
  const nodes: DagNode[] = [
    node({ id: "qc", implemented: true, produces: ["logs/qc.out"] }),
  ];
  const s = dagMachineSummary(nodes, lookup);
  assert.equal(s.auditPassed, false);
});

test("GPU 档位枚举固定为三档", () => {
  assert.deepEqual(Array.from(GPU_TIERS), ["cpu_ok", "gpu_helpful", "gpu_required"]);
});

/* ------------------------------------------------------------------ *
 * 阻断回归：R186 可追溯作用域 + lookup 非法档位
 * ------------------------------------------------------------------ */

test("同 node 但别的 owner 的产物被拒绝（R186）", () => {
  const otherOwner: ArtifactResolver = (id) =>
    id === "logs/qc.out"
      ? { exists: true, owner: "u2", project: "p1", run: "r1", node: "qc" }
      : undefined;
  const n = node({ id: "qc", implemented: true, produces: ["logs/qc.out"] });
  const scope = { owner: "u1", project: "p1", run: "r1" };
  const r = assertTraceable(n, otherOwner, scope);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /别的 owner/);
});

test("同 node 但别的 project 的产物被拒绝（R186）", () => {
  const otherProject: ArtifactResolver = (id) =>
    id === "logs/qc.out"
      ? { exists: true, owner: "u1", project: "p2", run: "r1", node: "qc" }
      : undefined;
  const n = node({ id: "qc", implemented: true, produces: ["logs/qc.out"] });
  const scope = { owner: "u1", project: "p1", run: "r1" };
  const r = assertTraceable(n, otherProject, scope);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /别的 project/);
});

test("同 node 但别的 run 的产物被拒绝（R186）", () => {
  const otherRun: ArtifactResolver = (id) =>
    id === "logs/qc.out"
      ? { exists: true, owner: "u1", project: "p1", run: "r2", node: "qc" }
      : undefined;
  const n = node({ id: "qc", implemented: true, produces: ["logs/qc.out"] });
  const scope = { owner: "u1", project: "p1", run: "r1" };
  const r = assertTraceable(n, otherRun, scope);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /别的 run/);
});

test("期望作用域匹配 + node 匹配 → 真实可追溯通过（R186 正例）", () => {
  const n = node({ id: "qc", implemented: true, produces: ["logs/qc.out"] });
  const scope = { owner: "u1", project: "p1", run: "r1" };
  assert.equal(assertTraceable(n, artifactResolver, scope).ok, true);
});

test("SKU lookup 返回非法档位 → 拒绝（R186-tier）", () => {
  const badSku: SkuTierLookup = () => "invalid" as unknown as "gpu_required";
  const n = node({
    id: "x",
    claimedGpu: "gpu_required",
    gpuSource: { kind: "sku_table", sku: "sc-foundation-v1" },
  });
  const r = assertGpuSourceReal(n, { skuTier: badSku });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /非法档位/);
});

test("runtime_env lookup 返回非法档位 → 拒绝（R186-tier）", () => {
  const badEnv: RuntimeEnvTierLookup = () => "hacked" as unknown as "gpu_required";
  const n = node({
    id: "gpu",
    claimedGpu: "gpu_required",
    gpuSource: { kind: "runtime_env", service: "cuda-runtime" },
  });
  const r = assertGpuSourceReal(n, { runtimeEnvTier: badEnv });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /非法档位/);
});

test("gpuSource.kind 非法枚举 → 拒绝（R186-tier，显式枚举校验）", () => {
  const n = node({
    id: "x",
    claimedGpu: "gpu_required",
    gpuSource: { kind: "hacker" as unknown as "sku_table" } as GpuSource,
  });
  const r = assertGpuSourceReal(n, lookup);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /来源种类.*不在合法枚举/);
});
