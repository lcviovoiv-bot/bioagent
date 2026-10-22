/**
 * T28 — 全面工具验证与独立科研评测（合同层）
 *
 * 上游 Biomni 缺少一套正式的科研评测治理：没有冻结接受标准/数据分割，没有把
 * 开发集与 held-out 集隔离，没有唯一写的研究 ledger，也没有逐工具的
 * validated/trade-off/rejected/inconclusive/blocked 决策与失败/成本留证。
 * 结果就是「把关键词命中当执行成功」「用假数据/模型自述填全量通过」这类假评测。
 *
 * 本模块是确定性、可测试的合同层，冻结「独立科研评测」的五类不变量，全部是
 * 纯判定函数，不真正跑模型、不真正切分数据：它回答「这样一份评测协议/结果，
 * 能不能判定为一次诚实、可复现的评测」的问题。
 *
 *   1. 评测协议冻结（接受标准 / 数据来源与分割 / 参数网格 / 混杂因素 /
 *      成本 / 停止条件）—— `assertEvalProtocolFrozen`；
 *   2. 开发与 held-out 隔离 —— `assertHeldOutIsolated`；
 *   3. 主控唯一写研究 ledger —— `assertLedgerSingleWriter`；
 *   4. 逐工具决策完整（五选一，且不能 missing）—— `assertToolDecisionComplete`；
 *   5. 失败与否定结果、成本留证 —— `assertNegativeResultsPreserved`。
 *
 * 真实评测运行属 held-out 评测目录的运行时工作；本层保证的是「评测治理被服务端
 * 强制、且每一类假评测都有可判定的拒绝语义」，下游（T29 迁移验收）可复用。
 */

/* ------------------------------------------------------------------ *
 * 类型
 * ------------------------------------------------------------------ */

/** 评测协议：一条必须「实验前冻结」的声明。 */
export interface EvalProtocol {
  /** 接受标准是否已冻结（不冻结即不可判定通过）。 */
  acceptanceCriteriaFrozen: boolean;
  /** 数据来源与 train/held-out 分割是否已冻结。 */
  dataSplitFrozen: boolean;
  /** 参数网格是否已冻结。 */
  paramGridFrozen: boolean;
  /** 混杂因素（患者/时间/批次）是否已登记。 */
  confoundersListed: boolean;
  /** 成本上限是否已冻结。 */
  costFrozen: boolean;
  /** 停止条件是否已冻结。 */
  stoppingConditionFrozen: boolean;
}

/** 工具评测结论（五选一，无「未定」）。 */
export type ToolVerdict =
  | "validated"
  | "trade-off"
  | "rejected"
  | "inconclusive"
  | "blocked";

/** 单个工具的评测记录。 */
export interface ToolEvaluation {
  /** 工具标识。 */
  id: string;
  /** 结论。 */
  verdict: ToolVerdict;
  /** 是否记录了失败/否定结果（而非只有正向结果）。 */
  hasNegativeRecord: boolean;
  /** 是否记录了成本。 */
  hasCostRecord: boolean;
}

/** 数据集成员标识（样本/患者/时间桶）。 */
export type MemberId = string;

/** 判定结果。 */
export type EvalCheck =
  | { ok: true }
  | { ok: false; reason: string };

/* ------------------------------------------------------------------ *
 * 1. 评测协议冻结
 * ------------------------------------------------------------------ */

/**
 * 判定评测协议是否「实验前冻结」。
 * 六项（接受标准/数据分割/参数网格/混杂/成本/停止条件）任一未冻结即拒绝 ——
 * 事后补接受标准、实验途中改分割，都等于没有可复现的评测。
 */
export function assertEvalProtocolFrozen(p: EvalProtocol): EvalCheck {
  const missing: string[] = [];
  if (!p.acceptanceCriteriaFrozen) missing.push("接受标准未冻结");
  if (!p.dataSplitFrozen) missing.push("数据来源/分割未冻结");
  if (!p.paramGridFrozen) missing.push("参数网格未冻结");
  if (!p.confoundersListed) missing.push("混杂因素未登记");
  if (!p.costFrozen) missing.push("成本上限未冻结");
  if (!p.stoppingConditionFrozen) missing.push("停止条件未冻结");
  if (missing.length > 0) {
    return { ok: false, reason: `评测协议未冻结：${missing.join("、")}` };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 2. 开发与 held-out 隔离
 * ------------------------------------------------------------------ */

/**
 * 判定开发集与 held-out 集是否隔离。
 * 只要有一个成员同时出现在两个集合里，即泄漏，拒绝。
 */
export function assertHeldOutIsolated(
  dev: ReadonlySet<MemberId>,
  heldOut: ReadonlySet<MemberId>,
): EvalCheck {
  for (const m of Array.from(heldOut)) {
    if (dev.has(m)) {
      return { ok: false, reason: `成员 ${m} 同时出现在开发集与 held-out 集（数据泄漏）` };
    }
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 3. 主控唯一写 ledger
 * ------------------------------------------------------------------ */

/**
 * 判定 ledger 写入者是否唯一。
 * 只有主控（writerId === "main-controller"）可写研究 ledger；其他写入者即拒绝。
 */
export function assertLedgerSingleWriter(
  writerId: string,
  mainControllerId = "main-controller",
): EvalCheck {
  if (writerId !== mainControllerId) {
    return { ok: false, reason: `非主控（${writerId}）写入研究 ledger，主控唯一写被破坏` };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 4. 逐工具决策完整
 * ------------------------------------------------------------------ */

/**
 * 判定每个工具的结论是否落入五选一，且无「未定」。
 * `verdict` 是受控枚举（编译期保证），这里主要拒绝「漏判」——传入的评测集合
 * 必须覆盖能力清单里声明的每个工具。
 */
export function assertToolDecisionComplete(
  evaluations: ToolEvaluation[],
  declaredToolIds: readonly string[],
): EvalCheck {
  const seen = new Set(evaluations.map((e) => e.id));
  const missing = declaredToolIds.filter((id) => !seen.has(id));
  if (missing.length > 0) {
    return { ok: false, reason: `以下工具未给结论：${missing.join("、")}` };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 5. 失败与否定结果、成本留证
 * ------------------------------------------------------------------ */

/**
 * 判定评测是否保留了失败/否定结果与成本。
 * 只报正向结果、不报失败与成本，是典型的假评测 —— 拒绝。
 */
export function assertNegativeResultsPreserved(
  evaluations: ToolEvaluation[],
): EvalCheck {
  const missingNegative = evaluations.filter((e) => !e.hasNegativeRecord);
  const missingCost = evaluations.filter((e) => !e.hasCostRecord);
  if (missingNegative.length > 0 || missingCost.length > 0) {
    const parts: string[] = [];
    if (missingNegative.length > 0) {
      parts.push(`未记录失败/否定结果：${missingNegative.map((e) => e.id).join("、")}`);
    }
    if (missingCost.length > 0) {
      parts.push(`未记录成本：${missingCost.map((e) => e.id).join("、")}`);
    }
    return { ok: false, reason: parts.join("；") };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 6. 综合评测门禁
 * ------------------------------------------------------------------ */

/**
 * 综合门禁：一份科研评测，只有同时满足以上五类不变量才算一次诚实评测。
 * 任何一类不满足都拒绝（fail-closed）。
 */
export function assertScientificEvalValid(input: {
  protocol: EvalProtocol;
  dev: ReadonlySet<MemberId>;
  heldOut: ReadonlySet<MemberId>;
  ledgerWriterId: string;
  evaluations: ToolEvaluation[];
  declaredToolIds: readonly string[];
}): EvalCheck {
  const checks: EvalCheck[] = [
    assertEvalProtocolFrozen(input.protocol),
    assertHeldOutIsolated(input.dev, input.heldOut),
    assertLedgerSingleWriter(input.ledgerWriterId),
    assertToolDecisionComplete(input.evaluations, input.declaredToolIds),
    assertNegativeResultsPreserved(input.evaluations),
  ];
  for (const c of checks) {
    if (!c.ok) return c;
  }
  return { ok: true };
}
