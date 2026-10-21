/**
 * T24 — 作业 DAG 机器与额度界面（合同层）
 *
 * 冻结「作业 DAG 可追溯 / GPU 能力来源真实 / 未支持功能明确不可用」三项不变量。
 * 本层是纯判定合同，不直接依赖 analysis-chain 的类型（避免与既有 DAG 数据耦合），
 * 而是定义一份可独立测试的「DAG 机器能力声明 + 可追溯性门禁」。
 *
 * 与既有代码分工：
 *  - `src/lib/pipelines/analysis-chain.ts` 定义 CHAIN_LAYERS / GPU_TIERS / SKU_GPU_TIER（数据来源）
 *  - `src/lib/workflow/stages.ts` 定义 WORKFLOW_STAGES（阶段机）
 *  - 本层冻结「DAG 节点 → 证据 → GPU 来源」的可追溯链条，以及「未支持能力必须显式不可用」的判定。
 */

/** GPU 能力档位（与 analysis-chain GPU_TIERS 语义一致，此处独立声明避免耦合）。 */
export const GPU_TIERS = ["cpu_ok", "gpu_helpful", "gpu_required"] as const;
export type GpuTier = (typeof GPU_TIERS)[number];

/** 一个 DAG 节点的 GPU 能力来源：必须落到「真实来源」而非凭空声明。 */
export type GpuSource =
  | { kind: "sku_table"; sku: string } // 来自 SKU_GPU_TIER 映射表（真实登记）
  | { kind: "runtime_env"; service: string } // 来自运行时环境服务声明
  | { kind: "unknown" }; // 未登记 → 不可声称有 GPU

/** 一个 DAG 节点。 */
export interface DagNode {
  id: string;
  label: string;
  /** 该节点宣称的 GPU 档位。 */
  claimedGpu: GpuTier;
  /** 该节点 GPU 能力的真实来源。 */
  gpuSource: GpuSource;
  /** 该节点的产出物（trace/日志/产物路径），可追溯性要求非空且真实。 */
  produces: string[];
  /** 该能力是否已实现（false 表示「未支持」）。 */
  implemented: boolean;
}

/** DAG 可追溯性审计单条结果。 */
export type DagTraceCheck =
  | { ok: true }
  | { ok: false; reason: string; nodeId: string };

/**
 * 判定「未支持功能是否被明确标注不可用」。
 * 已实现节点无需标注；未实现节点必须在能力声明里显式 unavailable，
 * 否则前端会误暴露一个点了没反应（或假成功）的入口 —— 这是 T24 的核心红线。
 */
export function assertUnsupportedMarked(node: DagNode): DagTraceCheck {
  if (node.implemented) return { ok: true };
  return {
    ok: false,
    reason: `节点 ${node.id}（${node.label}）未实现但未显式标注不可用，禁止暴露为可用能力`,
    nodeId: node.id,
  };
}

/**
 * GPU 能力来源真实性门禁：声称 gpu_required / gpu_helpful 的节点，必须落到真实来源。
 * 「unknown」来源却声称有 GPU → 伪成功风险，必须 fail-closed。
 */
export function assertGpuSourceReal(node: DagNode): DagTraceCheck {
  if (node.claimedGpu === "cpu_ok") return { ok: true };
  // 需要 GPU 的节点，来源必须是真实登记（sku_table / runtime_env），不能是 unknown。
  if (node.gpuSource.kind === "unknown") {
    return {
      ok: false,
      reason: `节点 ${node.id} 声称 ${node.claimedGpu} 但 GPU 来源未登记（unknown），拒绝伪成功`,
      nodeId: node.id,
    };
  }
  return { ok: true };
}

/**
 * DAG 节点可追溯性门禁：每个已实现节点必须有至少一个真实产出物路径。
 * 空 produces 表示「只有节点没有证据」，不可追溯。
 */
export function assertTraceable(node: DagNode): DagTraceCheck {
  if (!node.implemented) return { ok: true }; // 未实现节点无需产物
  if (node.produces.length === 0) {
    return {
      ok: false,
      reason: `节点 ${node.id} 已实现但无可追溯产出物（produces 为空）`,
      nodeId: node.id,
    };
  }
  return { ok: true };
}

/** 对整张 DAG 做可追溯性 + GPU 真实性 + 未支持标注的联合审计。 */
export function auditDagMachine(nodes: DagNode[]): {
  ok: boolean;
  failures: DagTraceCheck[];
  unsupported: DagNode[];
  gpuRequiredNodes: DagNode[];
} {
  const failures: DagTraceCheck[] = [];
  const unsupported: DagNode[] = [];
  const gpuRequiredNodes: DagNode[] = [];

  for (const node of nodes) {
    if (!node.implemented) unsupported.push(node);
    if (node.claimedGpu === "gpu_required") gpuRequiredNodes.push(node);

    const checks = [assertUnsupportedMarked(node), assertGpuSourceReal(node), assertTraceable(node)];
    for (const c of checks) {
      if (!c.ok) failures.push(c);
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    unsupported,
    gpuRequiredNodes,
  };
}

/**
 * 生成一份「可追溯 DAG 摘要」：节点数 / 未支持数 / GPU 必需数 / 是否通过审计。
 * 用于额度界面展示「这台机器当前能跑什么、哪些明确不可用」。
 */
export function dagMachineSummary(nodes: DagNode[]): {
  total: number;
  implemented: number;
  unsupported: number;
  gpuRequired: number;
  auditPassed: boolean;
  unsupportedIds: string[];
} {
  const audit = auditDagMachine(nodes);
  return {
    total: nodes.length,
    implemented: nodes.filter((n) => n.implemented).length,
    unsupported: audit.unsupported.length,
    gpuRequired: audit.gpuRequiredNodes.length,
    auditPassed: audit.ok,
    unsupportedIds: audit.unsupported.map((n) => n.id),
  };
}
