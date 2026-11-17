/**
 * T25 — 报告与离线复现包（合同层）
 *
 * 冻结「数值从表重算 / 脚本·环境·输入·输出 manifest 完整 / 实际 replay 后才标可复现」三项不变量。
 * 本层仅检查声明，不能认证执行证据或实际数值重算。通用可复现结论始终 fail-closed，
 * 直到接入受信任的真实执行记录与独立数值验证。
 *
 * 与既有代码分工：
 *  - `src/lib/execution/analysis-script.ts` 的 `shipTianheRuntimeCode` / `renderTianheReproduce` 负责产出 SHA 清单与复现说明
 *  - `src/lib/literature/reproduce.ts` 负责论文信号→流水线映射
 *  - 本层冻结「复现包可复现性判定」的合同，是上述产物的下游门禁。
 */

/** 复现包的四类 manifest 组件。 */
export const REPRO_MANIFEST_COMPONENTS = ["script", "environment", "input", "output"] as const;
export type ReproManifestComponent = (typeof REPRO_MANIFEST_COMPONENTS)[number];

/** 数值重算来源：报告里的关键数值必须能追溯到「表 + 重算命令」，否则不可信。 */
export interface NumericRecomputeSource {
  /** 数值来自哪张表/哪个统计量。 */
  fromTable: string;
  /** 重算该数值的命令（脚本/函数调用）。 */
  recomputeCommand: string;
  /** 该数值在报告里出现的原文（用于核对）。 */
  reportedValue: string;
}

/** 复现包的完整声明。 */
export interface ReproPackageClaim {
  /** 四类 manifest 各自的完整性：null 表示缺失。 */
  manifests: Partial<Record<ReproManifestComponent, { present: boolean; detail?: string }>>;
  /** 关键数值的重算来源列表。 */
  numericSources: NumericRecomputeSource[];
  /** 调用方的 replay 声明；本字段不构成执行证据。 */
  replayed: boolean;
  /** 调用方的比对声明；本字段不构成执行证据。 */
  replayMatches?: boolean;
}

/** 复现性判定结果。 */
export type ReproVerdict =
  | { reproducible: true }
  | { reproducible: false; reasons: string[] };

/**
 * 门禁一：四类 manifest 必须齐全。缺 script/environment/input/output 任一 → 不可标可复现。
 */
export function missingManifestComponents(claim: ReproPackageClaim): ReproManifestComponent[] {
  return REPRO_MANIFEST_COMPONENTS.filter((c) => {
    const m = claim.manifests[c];
    return !m || !m.present;
  });
}

/**
 * 门禁二：数值可重算。报告里的关键数值必须至少有一个重算来源（fromTable + recomputeCommand）。
 * 空 numericSources → 数值无法从表重算，不可标可复现。
 */
export function numericRecomputeGaps(claim: ReproPackageClaim): string[] {
  if (claim.numericSources.length === 0) {
    return ["报告关键数值无重算来源（numericSources 为空），数值无法从表重算"];
  }
  const gaps: string[] = [];
  for (const s of claim.numericSources) {
    if (!s.fromTable.trim() || !s.recomputeCommand.trim() || !s.reportedValue.trim()) {
      gaps.push(`数值重算来源不完整：fromTable/recomputeCommand/reportedValue 三者须齐（${JSON.stringify(s)}）`);
    }
  }
  return gaps;
}

/**
 * 门禁三：实际 replay 且比对一致后才标可复现。这是 T25 最硬的一条：
 * 绝不能「没跑过就声称可复现」，也绝不能「跑了但没结论（缺省/空值）就放过」。
 *
 * 调用方提供的布尔值不能证明实际执行，当前所有声明均不能通过权威门禁。
 */
export function replayGate(claim: ReproPackageClaim): string[] {
  if (!claim.replayed) {
    return ["未实际 replay，禁止标注可复现（必须先真实重新执行并比对结果）"];
  }
  if (claim.replayMatches !== true) {
    return ["已 replay 但无明确一致结论（replayMatches 必须显式为 true），不可标可复现"];
  }
  return ["调用方的 replay 声明不是可验证执行证据，暂不可标注可复现"];
}

/**
 * 综合判定：当前缺少可信执行与数值验证，始终 fail-closed，返回全部原因。
 */
export function assessReproducibility(claim: ReproPackageClaim): ReproVerdict {
  const reasons: string[] = [];

  const missing = missingManifestComponents(claim);
  if (missing.length > 0) {
    reasons.push(`manifest 不完整：缺少 ${missing.join(" / ")}`);
  }

  reasons.push(...numericRecomputeGaps(claim));
  reasons.push(...replayGate(claim));

  if (reasons.length === 0) {
    return { reproducible: true };
  }
  return { reproducible: false, reasons };
}

/**
 * 构造一份「结构完整但尚未 replay」的复现包声明骨架。
 * 默认 replayed=false，不提供 replayMatches，也不填造具体数值来源。
 * partial 可以覆盖默认值，但调用方声明无法单独构成可信 replay 证据。
 * （测试所需的「已复现」fixture 请在各测试文件内自行构造，不在此生产模块默认产出。）
 */
export function newReproPackageClaim(partial: Partial<ReproPackageClaim> = {}): ReproPackageClaim {
  return {
    manifests: {
      script: { present: true },
      environment: { present: true },
      input: { present: true },
      output: { present: true },
    },
    numericSources: [],
    replayed: false,
    ...partial,
  };
}
