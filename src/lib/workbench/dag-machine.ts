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

/** GPU 来源种类枚举（fail-closed 守卫用）。 */
const GPU_SOURCE_KINDS: readonly string[] = ["sku_table", "runtime_env", "unknown"];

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
  /**
   * 未实现能力必须显式声明不可用（true）。已实现节点此字段应为 false/缺省。
   * 没有这个字段就无法表达「未实现但已正确标注不可用」的合法状态。
   */
  unavailable?: boolean;
}

/** DAG 可追溯性审计单条结果。 */
export type DagTraceCheck =
  | { ok: true }
  | { ok: false; reason: string; nodeId: string };

/** SKU 档位查询函数：由运行时注入真实 SKU_GPU_TIER 映射（或可信观测），返回该 SKU 的真实 GPU 档位；未知 SKU 返回 undefined。 */
export type SkuTierLookup = (sku: string) => GpuTier | undefined;

/** 运行时环境服务的 GPU 档位查询：返回该服务真实申报的 GPU 档位；未知服务返回 undefined。 */
export type RuntimeEnvTierLookup = (service: string) => GpuTier | undefined;

/**
 * 可信 artifact 解析器：由运行时注入真实产物存储的解析能力，按 artifact id
 * 返回其存在性及 owner/project/run/node 绑定。解析不到（undefined）即视为
 * 「不存在」。这是可追溯性的「真实存在验证」层，与纯字段检查（非空）分开。
 */
export type ResolvedArtifact = {
  exists: boolean;
  owner: string;
  project: string;
  run: string;
  node: string;
};

export type ArtifactResolver = (artifactId: string) => ResolvedArtifact | undefined;

/**
 * 真实可追溯验证的「服务端期望作用域」：产物必须绑定到当前 run 的
 * owner/project/run，node 则绑定到声明的节点 id。只有提供了这份期望作用域，
 * 解析器返回的 artifact 才能与「服务端期望」逐项比对，杜绝「同 node 但来自
 * 别的 owner/project/run」的产物被误认为本 run 的产物。
 */
export type ExpectedArtifactScope = {
  owner: string;
  project: string;
  run: string;
};

/**
 * 判定「未支持功能是否被明确标注不可用」。
 * 已实现节点无需标注；未实现节点必须在能力声明里显式 unavailable，
 * 否则前端会误暴露一个点了没反应（或假成功）的入口 —— 这是 T24 的核心红线。
 */
export function assertUnsupportedMarked(node: DagNode): DagTraceCheck {
  if (node.implemented) return { ok: true };
  if (node.unavailable === true) return { ok: true }; // 未实现但已显式标注不可用 = 合法状态
  return {
    ok: false,
    reason: `节点 ${node.id}（${node.label}）未实现但未显式标注不可用（unavailable 未置 true），禁止暴露为可用能力`,
    nodeId: node.id,
  };
}

/**
 * GPU 能力来源真实性门禁：声称 gpu_required / gpu_helpful 的节点，必须落到真实来源，
 * 且该来源登记的真实档位必须与节点声称的档位一致。
 *
 * 判定规则（fail-closed）：
 *  - 声称 cpu_ok → 无需 GPU 来源，通过；
 *  - 来源 unknown → 拒绝；
 *  - 来源 sku_table → SKU 必须存在且真实档位 >= 声称档位，否则拒绝；
 *  - 来源 runtime_env → 服务必须申报且档位 >= 声称档位，否则拒绝。
 *
 * 档位强度：cpu_ok < gpu_helpful < gpu_required。
 */
export function assertGpuSourceReal(
  node: DagNode,
  lookup?: { skuTier?: SkuTierLookup; runtimeEnvTier?: RuntimeEnvTierLookup },
): DagTraceCheck {
  const tierRank: Record<GpuTier, number> = { cpu_ok: 0, gpu_helpful: 1, gpu_required: 2 };

  // 枚举合法性门禁：claimedGpu 必须落在 GPU_TIERS 内。非法值（如运行时注入的
  // 任意字符串）会导致 tierRank 查表得 undefined，使后续 `real < claimed` 恒为
  // false 而 fail-open 放行。这里先 fail-closed 拒绝非法档位。
  if (!GPU_TIERS.includes(node.claimedGpu)) {
    return {
      ok: false,
      reason: `节点 ${node.id} 声称的 GPU 档位「${node.claimedGpu}」不在合法枚举内，拒绝`,
      nodeId: node.id,
    };
  }

  if (node.claimedGpu === "cpu_ok") return { ok: true };

  const claimed = tierRank[node.claimedGpu];

  // gpuSource.kind 枚举合法性门禁：运行时注入的非法 kind（不在 sku_table/
  // runtime_env/unknown 内）不能依赖「if-else 恰好落到 runtime_env 分支」这种
  // 偶然路径，必须显式 fail-closed 拒绝（R186-tier）。
  if (!GPU_SOURCE_KINDS.includes(node.gpuSource.kind)) {
    return {
      ok: false,
      reason: `节点 ${node.id} 的 GPU 来源种类「${node.gpuSource.kind}」不在合法枚举内，拒绝`,
      nodeId: node.id,
    };
  }

  if (node.gpuSource.kind === "unknown") {
    return {
      ok: false,
      reason: `节点 ${node.id} 声称 ${node.claimedGpu} 但 GPU 来源未登记（unknown），拒绝伪成功`,
      nodeId: node.id,
    };
  }

  if (node.gpuSource.kind === "sku_table") {
    const sku = node.gpuSource.sku;
    if (!lookup?.skuTier) {
      return { ok: false, reason: `节点 ${node.id} 使用 sku_table 来源但未注入真实 SKU 档位查询，无法核验`, nodeId: node.id };
    }
    const real = lookup.skuTier(sku);
    if (real === undefined) {
      return { ok: false, reason: `节点 ${node.id} 声称 ${node.claimedGpu} 但 SKU ${sku} 不存在于真实档位映射`, nodeId: node.id };
    }
    // 查询返回值本身必须落在合法档位枚举内：lookup 返回非法档位（如运行时注入的
    // 任意字符串）会让 tierRank 查表得 undefined，使 `undefined < claimed` 恒 false
    // 而 fail-open 放行。先对返回值做枚举校验（fail-closed）。
    if (!GPU_TIERS.includes(real)) {
      return { ok: false, reason: `节点 ${node.id} 的 SKU ${sku} 查询返回非法档位「${real}」，不在合法枚举内`, nodeId: node.id };
    }
    if (tierRank[real] < claimed) {
      return { ok: false, reason: `节点 ${node.id} 声称 ${node.claimedGpu} 但 SKU ${sku} 真实档位仅为 ${real}，档位不符`, nodeId: node.id };
    }
    return { ok: true };
  }

  // runtime_env
  const service = node.gpuSource.service;
  if (!lookup?.runtimeEnvTier) {
    return { ok: false, reason: `节点 ${node.id} 使用 runtime_env 来源但未注入运行时环境档位查询，无法核验`, nodeId: node.id };
  }
  const real = lookup.runtimeEnvTier(service);
  if (real === undefined) {
    return { ok: false, reason: `节点 ${node.id} 声称 ${node.claimedGpu} 但运行时服务 ${service} 未申报 GPU 档位`, nodeId: node.id };
  }
  if (!GPU_TIERS.includes(real)) {
    return { ok: false, reason: `节点 ${node.id} 的运行时服务 ${service} 查询返回非法档位「${real}」，不在合法枚举内`, nodeId: node.id };
  }
  if (tierRank[real] < claimed) {
    return { ok: false, reason: `节点 ${node.id} 声称 ${node.claimedGpu} 但运行时服务 ${service} 真实档位仅为 ${real}，档位不符`, nodeId: node.id };
  }
  return { ok: true };
}

/**
 * DAG 节点可追溯性门禁：每个已实现节点必须有至少一个「非空」的真实产出物路径。
 * 空 produces、或含空字符串/纯空白占位的 produces，都视为不可追溯（fail-closed）。
 *
 * 分两层，语义严格分开：
 *  1. 「字段声明完整」检查（始终执行）：produces 非空、无空占位；
 *  2. 「真实可追溯验证」（注入可信 resolver + 期望作用域时执行）：每个产物必须能被
 *     可信解析器解析到真实存在的 artifact，且其 node 绑定匹配当前节点、owner/project/run
 *     匹配期望作用域 —— 拒绝「不存在的虚构产物」（`artifact:does-not-exist`）、
 *     「别的 node 的产物」，以及「同 node 但来自别的 owner/project/run 的产物」。
 *
 * 无 resolver 时本函数只返回「字段声明」结论（供单点字段检查用）；完整审计
 * 必须走 `auditDagMachine`，那里对「已实现且有产物但未注入 resolver」的节点
 * fail-closed，防止省略 resolver 得到绿色通过。
 */
export function assertTraceable(
  node: DagNode,
  resolver?: ArtifactResolver,
  expectedScope?: ExpectedArtifactScope,
): DagTraceCheck {
  if (!node.implemented) return { ok: true }; // 未实现节点无需产物
  const realProduces = node.produces.filter((p) => p && p.trim().length > 0);
  if (realProduces.length === 0) {
    return {
      ok: false,
      reason: `节点 ${node.id} 已实现但无可追溯产出物（produces 为空或仅含空占位），不可追溯`,
      nodeId: node.id,
    };
  }
  // 真实可追溯验证：只有注入可信解析器时执行。解析不到（undefined）或 exists=false，
  // 说明产物是虚构的；node/owner/project/run 绑定不匹配说明是别的 run 的产物。
  // 关键（R186）：真实可追溯验证「强制」比较服务端期望 owner/project/run/node ——
  // 只注入 resolver 却省略期望作用域，无法完成 owner/project/run 比对，fail-closed
  // 拒绝，而不是退化成「只比较 node」放行同 node 但别的 owner/project/run 的产物。
  if (resolver) {
    if (!expectedScope) {
      return {
        ok: false,
        reason: `节点 ${node.id} 的真实可追溯验证缺少期望作用域（owner/project/run），无法比对服务端期望，拒绝`,
        nodeId: node.id,
      };
    }
    for (const p of realProduces) {
      const a = resolver(p);
      if (!a || !a.exists) {
        return { ok: false, reason: `节点 ${node.id} 的产物 ${p} 无法解析到真实 artifact（不存在或已撤权），不可追溯`, nodeId: node.id };
      }
      if (a.node !== node.id) {
        return { ok: false, reason: `节点 ${node.id} 的产物 ${p} 绑定到别的节点 ${a.node}，不可追溯`, nodeId: node.id };
      }
      if (a.owner !== expectedScope.owner) {
        return { ok: false, reason: `节点 ${node.id} 的产物 ${p} 属于别的 owner ${a.owner}（期望 ${expectedScope.owner}），不可追溯`, nodeId: node.id };
      }
      if (a.project !== expectedScope.project) {
        return { ok: false, reason: `节点 ${node.id} 的产物 ${p} 属于别的 project ${a.project}（期望 ${expectedScope.project}），不可追溯`, nodeId: node.id };
      }
      if (a.run !== expectedScope.run) {
        return { ok: false, reason: `节点 ${node.id} 的产物 ${p} 属于别的 run ${a.run}（期望 ${expectedScope.run}），不可追溯`, nodeId: node.id };
      }
    }
  }
  return { ok: true };
}

/**
 * 对整张 DAG 做可追溯性 + GPU 真实性 + 未支持标注的联合审计。
 *
 * 关键（R186）：对「已实现且有真实产物」的节点，若未注入可信 artifactResolver，
 * 则这些节点的「真实可追溯验证」无法完成 —— 不能省略 resolver 得到绿色通过。
 * 因此：
 *   - 无 resolver 时，已实现且 produces 非空的节点 → 记一条「缺少可信解析器」失败；
 *   - 有 resolver 时，对每个已实现节点做真实存在验证（含 node 与期望 owner/project/run 绑定）。
 * 未实现节点、以及无产物的已实现节点仍由 assertTraceable 的字段检查拒绝。
 */
export function auditDagMachine(
  nodes: DagNode[],
  lookup?: { skuTier?: SkuTierLookup; runtimeEnvTier?: RuntimeEnvTierLookup },
  artifactResolver?: ArtifactResolver,
  expectedScope?: ExpectedArtifactScope,
): {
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

    const checks: DagTraceCheck[] = [
      assertUnsupportedMarked(node),
      assertGpuSourceReal(node, lookup),
    ];

    // 真实可追溯验证：已实现且有非空产物的节点，必须注入可信 resolver，
    // 否则不能完成「真实存在验证」（fail-closed，不能省略 resolver 得到绿色）。
    const hasRealProduces = node.implemented && node.produces.some((p) => p && p.trim().length > 0);
    if (hasRealProduces && !artifactResolver) {
      failures.push({
        ok: false,
        reason: `节点 ${node.id} 已实现且有产出物，但未注入可信 artifact 解析器，无法完成真实可追溯验证（不可省略 resolver 得到绿色通过）`,
        nodeId: node.id,
      });
    } else {
      checks.push(assertTraceable(node, artifactResolver, expectedScope));
    }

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
 *
 * 摘要沿用与审计同一份证明：真实可追溯验证必须注入可信 resolver 与期望作用域，
 * 省略 resolver 时审计必然不通过（auditPassed=false），不得伪造绿色。
 */
export function dagMachineSummary(
  nodes: DagNode[],
  lookup?: { skuTier?: SkuTierLookup; runtimeEnvTier?: RuntimeEnvTierLookup },
  artifactResolver?: ArtifactResolver,
  expectedScope?: ExpectedArtifactScope,
): {
  total: number;
  implemented: number;
  unsupported: number;
  gpuRequired: number;
  auditPassed: boolean;
  unsupportedIds: string[];
} {
  const audit = auditDagMachine(nodes, lookup, artifactResolver, expectedScope);
  return {
    total: nodes.length,
    implemented: nodes.filter((n) => n.implemented).length,
    unsupported: audit.unsupported.length,
    gpuRequired: audit.gpuRequiredNodes.length,
    auditPassed: audit.ok,
    unsupportedIds: audit.unsupported.map((n) => n.id),
  };
}
