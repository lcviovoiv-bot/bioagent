/**
 * Scientific design audit — T14 (P5).
 *
 * The run state machine (`orchestrator.ts`) already gates *artifacts*: a step
 * must emit a table with the right columns, a figure, and so on. What it does
 * not check is whether the *experimental design* the plan encodes is actually
 * valid before any compute is spent. That is this module's job.
 *
 * It answers the three A03/A04 design questions that a drafted plan must
 * survive before it can be approved for a paid submission:
 *
 *   1. Paired / repeated-measure / rank — is the design matrix full rank, are
 *      repeated measures on one subject modelled, and is nothing confounded?
 *   2. Are the expected outputs and statistical thresholds reviewable?
 *   3. Does the plan *not* demand significance or PCA separation as a hard
 *      pass condition (which would train the agent to overfit / fake results)?
 *
 * Every check returns a structured verdict: `pass` (valid), `warn` (needs an
 * explicit human decision), or `fail` (must be fixed before submit). A fail is
 * a hard block — the same philosophy as `passGate`: a gate an agent can talk
 * its way past is not a gate.
 */

/** One sample's annotation. Extra factors (celltype, sex, …) ride the index. */
export type SampleAnnotation = {
  sampleId: string;
  /** Primary treatment / group. */
  condition: string;
  /** Biological replicate unit (donor / patient / cell line). */
  subjectId?: string;
  /** Technical batch. */
  batch?: string;
  [factor: string]: string | undefined;
};

export type StatisticalThresholds = {
  fdr?: number | null;
  pValue?: number | null;
  log2FoldChange?: number | null;
};

export type DesignAuditInput = {
  /** R-style design, e.g. `~ condition + batch` or `~ cell + condition`. */
  formula: string;
  samples: SampleAnnotation[];
  /** Optional raw counts, [feature][sample]. Column order matches `samples`. */
  countsMatrix?: number[][];
  thresholds?: StatisticalThresholds;
  /** Plan acceptance criteria, scanned for forced-significance/PCA patterns. */
  acceptanceCriteria?: string[];
};

export type DesignCheck = {
  name: string;
  status: "pass" | "fail" | "warn";
  detail: string;
};

const FACTOR_NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/;

/** Accept only an intercept plus additive categorical factors. */
function parseFormula(formula: string): { ok: boolean; factors: string[]; reason?: string } {
  const s = formula.trim();
  if (!s.startsWith("~")) return { ok: false, factors: [], reason: "公式必须以 ~ 开始" };
  const rhs = s.slice(1).trim();
  if (!rhs) return { ok: false, factors: [], reason: "公式缺少设计因子" };
  const terms = rhs.replace(/^1\s*\+\s*/, "").split("+").map((term) => term.trim());
  if (!terms.length || terms.some((term) => !term)) {
    return { ok: false, factors: [], reason: "公式包含空项或不完整的加法项" };
  }
  if (terms.some((term) => !FACTOR_NAME.test(term))) {
    return { ok: false, factors: [], reason: "仅支持简单因子名与加法模型；交互、变换、减项和其他公式语法需先人工处理" };
  }
  if (new Set(terms).size !== terms.length) {
    return { ok: false, factors: [], reason: "公式中存在重复因子" };
  }
  return { ok: true, factors: terms };
}

function matrixRank(matrix: number[][]): number {
  if (!matrix.length || !matrix[0]?.length) return 0;
  const work = matrix.map((row) => [...row]);
  const rowCount = work.length;
  const columnCount = work[0].length;
  let rank = 0;
  const epsilon = 1e-10;
  for (let column = 0; column < columnCount && rank < rowCount; column += 1) {
    let pivot = rank;
    for (let row = rank + 1; row < rowCount; row += 1) {
      if (Math.abs(work[row][column]) > Math.abs(work[pivot][column])) pivot = row;
    }
    if (Math.abs(work[pivot][column]) <= epsilon) continue;
    [work[rank], work[pivot]] = [work[pivot], work[rank]];
    const divisor = work[rank][column];
    for (let c = column; c < columnCount; c += 1) work[rank][c] /= divisor;
    for (let row = 0; row < rowCount; row += 1) {
      if (row === rank) continue;
      const scale = work[row][column];
      if (Math.abs(scale) <= epsilon) continue;
      for (let c = column; c < columnCount; c += 1) work[row][c] -= scale * work[rank][c];
    }
    rank += 1;
  }
  return rank;
}

function designMatrix(samples: SampleAnnotation[], factors: string[]): number[][] {
  const levels = new Map<string, string[]>();
  for (const factor of factors) {
    levels.set(factor, [...new Set(samples.map((sample) => sample[factor] ?? ""))].sort());
  }
  return samples.map((sample) => [
    1,
    ...factors.flatMap((factor) => (levels.get(factor) ?? []).slice(1).map((level) => Number(sample[factor] === level))),
  ]);
}

function pass(name: string, detail: string): DesignCheck {
  return { name, status: "pass", detail };
}
function warn(name: string, detail: string): DesignCheck {
  return { name, status: "warn", detail };
}
function fail(name: string, detail: string): DesignCheck {
  return { name, status: "fail", detail };
}

/**
 * Audit a scientific design. Returns one check per concern. `fail` checks are
 * hard blocks; `warn` checks need an explicit human decision (do not silently
 * auto-approve a paired design or an unspecified threshold).
 */
export function auditScientificDesign(input: DesignAuditInput): DesignCheck[] {
  const checks: DesignCheck[] = [];
  const { formula, samples, countsMatrix, thresholds, acceptanceCriteria } = input;

  // --- formula ----------------------------------------------------------
  const parsed = parseFormula(formula);
  if (!parsed.ok) {
    checks.push(fail("formula_parse", `设计公式「${formula}」无法解析或超出支持范围：${parsed.reason}`));
  } else {
    checks.push(pass("formula_parse", `设计公式 ${formula}`));
    if (!parsed.factors.includes("condition")) {
      checks.push(fail("condition_in_formula", "设计公式必须包含 condition 效应，才能比较处理组"));
    } else {
      checks.push(pass("condition_in_formula", "设计公式包含 condition 效应"));
    }
  }

  // --- samples ----------------------------------------------------------
  const ids = samples.map((s) => s.sampleId);
  if (!samples.length) {
    checks.push(fail("samples_present", "至少需要一个样本才能审核设计"));
  } else {
    checks.push(pass("samples_present", `${samples.length} 个样本`));
  }
  if (ids.some((id) => !id?.trim())) {
    checks.push(fail("sample_ids_present", "每个样本都必须有非空 sampleId"));
  } else {
    checks.push(pass("sample_ids_present", "所有样本 ID 均非空"));
  }
  if (new Set(ids).size !== ids.length) {
    checks.push(fail("sample_ids_unique", "样本 ID 重复"));
  } else {
    checks.push(pass("sample_ids_unique", `${ids.length} 个样本 ID 唯一`));
  }

  const missingCondition = samples.filter((s) => !s.condition?.trim());
  if (missingCondition.length) {
    checks.push(fail("condition_present", `${missingCondition.length} 个样本缺少 condition`));
  } else {
    checks.push(pass("condition_present", "所有样本都有 condition"));
  }

  const hasSubjectIds = samples.some((sample) => Boolean(sample.subjectId?.trim()));
  const missingSubjectIds = hasSubjectIds && samples.some((sample) => !sample.subjectId?.trim());
  if (missingSubjectIds) {
    checks.push(fail("subject_ids_complete", "提供 subjectId 时，所有样本都必须有 subjectId 才能按生物学重复计数"));
  }
  const conditionSubjects = new Map<string, Set<string>>();
  const conditionSampleCounts = new Map<string, number>();
  const subjectConditionRows = new Set<string>();
  let repeatedSubjectConditionRows = 0;
  for (const sample of samples) {
    const condition = sample.condition?.trim();
    if (!condition) continue;
    conditionSampleCounts.set(condition, (conditionSampleCounts.get(condition) ?? 0) + 1);
    if (hasSubjectIds && sample.subjectId?.trim()) {
      const subjects = conditionSubjects.get(condition) ?? new Set<string>();
      subjects.add(sample.subjectId);
      conditionSubjects.set(condition, subjects);
      const rowKey = JSON.stringify([sample.subjectId, condition]);
      if (subjectConditionRows.has(rowKey)) repeatedSubjectConditionRows += 1;
      subjectConditionRows.add(rowKey);
    }
  }
  const conditionCounts = hasSubjectIds
    ? new Map([...conditionSubjects.entries()].map(([condition, subjects]) => [condition, subjects.size]))
    : conditionSampleCounts;
  if (conditionSampleCounts.size < 2) {
    checks.push(fail("condition_levels", "condition 必须至少包含两个实际观察到的组，才能估计组间效应"));
  } else {
    checks.push(pass("condition_levels", `${conditionSampleCounts.size} 个 condition 组`));
  }
  if (repeatedSubjectConditionRows) {
    checks.push(warn("technical_replicate_rows", `${repeatedSubjectConditionRows} 个额外样本行来自相同 subjectId + condition；不计为新的生物学重复，分析前应汇总技术重复`));
  }
  const underReplicated = [...conditionCounts.entries()].filter(([, n]) => n < 2);
  if (underReplicated.length) {
    checks.push(
      fail(
        "min_replicates",
        `以下 condition 的独立生物学重复数 < 2（无法估计组内方差）：${underReplicated.map(([c, n]) => `${c}(${n})`).join("、")}`,
      ),
    );
  } else if (conditionCounts.size > 0) {
    checks.push(pass("min_replicates", `各组独立生物学重复数：${[...conditionCounts.entries()].map(([c, n]) => `${c}=${n}`).join("、")}`));
  }

  // Formula factors must exist as (non-empty) columns on the samples.
  if (parsed.ok) {
    const absent = parsed.factors.filter((f) => samples.some((s) => !s[f]?.trim()));
    if (absent.length) {
      checks.push(fail("formula_factors_present", `设计因子在样本注释中缺失：${absent.join("、")}`));
    } else {
      checks.push(pass("formula_factors_present", `设计因子齐全：${parsed.factors.join("、")}`));
    }

    const constantFactors = parsed.factors.filter((factor) => new Set(samples.map((sample) => sample[factor])).size < 2);
    if (constantFactors.length) {
      checks.push(fail("constant_formula_factor", `以下公式因子只有一个（或零个）实际水平，无法估计其效应：${constantFactors.join("、")}`));
    }

    if (!missingSubjectIds && parsed.factors.every((factor) => samples.every((sample) => Boolean(sample[factor]?.trim())))) {
      const rankSamples = samples.filter((sample, index) => {
        if (!hasSubjectIds) return true;
        const first = samples.findIndex((candidate) => candidate.subjectId === sample.subjectId &&
          parsed.factors.every((factor) => candidate[factor] === sample[factor]));
        return first === index;
      });
      const matrix = designMatrix(rankSamples, parsed.factors);
      const columns = matrix[0]?.length ?? 0;
      const rank = matrixRank(matrix);
      if (rank < columns) {
        checks.push(fail("design_matrix_rank", `设计矩阵秩亏：rank=${rank}, columns=${columns}；因子无法独立估计`));
      } else if (rankSamples.length <= columns) {
        checks.push(fail("design_residual_df", `设计矩阵没有残差自由度：${rankSamples.length} 个独立设计单元、${columns} 列`));
      } else {
        checks.push(pass("design_matrix_rank", `设计矩阵满秩：rank=${rank}, columns=${columns}, residualDf=${rankSamples.length - columns}`));
      }
    }
  }

  // --- paired / repeated measure ---------------------------------------
  const subjectConditions = new Map<string, Set<string>>();
  for (const s of samples) {
    if (!s.subjectId?.trim() || !s.condition?.trim()) continue;
    const set = subjectConditions.get(s.subjectId) ?? new Set<string>();
    set.add(s.condition);
    subjectConditions.set(s.subjectId, set);
  }
  const pairedSubjects = [...subjectConditions.entries()].filter(([, conds]) => conds.size > 1).map(([subj]) => subj);
  if (pairedSubjects.length) {
    const subjectModelled = parsed.ok && parsed.factors.includes("subjectId");
    const note = `检测到 ${pairedSubjects.length} 个受试者出现在多个 condition（配对/重复测量设计）`;
    checks.push(
      subjectModelled
        ? pass("paired_design_modelled", `${note}，且设计已建模 subjectId`)
        : warn(
            "paired_design_modelled",
            `${note}，但设计公式未建模 subjectId。差异分析必须配对（如 ~ subjectId + condition 或 paired test），否则会误把配对样本当独立重复`,
          ),
    );
  } else {
    checks.push(pass("paired_design_modelled", "未检测到同一受试者跨 condition 的配对结构"));
  }

  // --- counts matrix ----------------------------------------------------
  if (countsMatrix) {
    const sampleCount = samples.length;
    const colMismatch = countsMatrix.some((row) => row.length !== sampleCount);
    if (colMismatch || !countsMatrix.length) {
      checks.push(fail("counts_dimensions", "counts 矩阵列数与样本数不一致（矩阵列错位）"));
    } else {
      checks.push(pass("counts_dimensions", `counts 矩阵 ${countsMatrix.length} 个特征 × ${sampleCount} 个样本`));
      let nonInteger = 0;
      let negative = 0;
      for (const row of countsMatrix) {
        for (const v of row) {
          if (!Number.isInteger(v)) nonInteger++;
          else if (v < 0) negative++;
        }
      }
      if (nonInteger || negative) {
        checks.push(
          fail(
            "counts_integer_nonnegative",
            `counts 矩阵含非负整数外的值：非整数 ${nonInteger} 个、负数 ${negative} 个（DESeq2 等要求整数 counts）`,
          ),
        );
      } else {
        checks.push(pass("counts_integer_nonnegative", "counts 均为非负整数"));
      }
    }
  } else {
    checks.push(warn("counts_absent", "未提供 counts 矩阵，无法校验列对齐与整数性"));
  }

  // --- statistical thresholds ------------------------------------------
  const hasFdr = typeof thresholds?.fdr === "number";
  const hasP = typeof thresholds?.pValue === "number";
  const hasLfc = typeof thresholds?.log2FoldChange === "number";
  if (hasFdr && !Number.isFinite(thresholds!.fdr)) {
    checks.push(fail("thresholds_fdr_finite", `FDR 阈值必须为有限数值，当前 ${thresholds!.fdr}`));
  }
  if (hasP && !Number.isFinite(thresholds!.pValue)) {
    checks.push(fail("thresholds_pvalue_finite", `p 值阈值必须为有限数值，当前 ${thresholds!.pValue}`));
  }
  if (hasLfc && !Number.isFinite(thresholds!.log2FoldChange)) {
    checks.push(fail("thresholds_lfc_finite", `log2FoldChange 阈值必须为有限数值，当前 ${thresholds!.log2FoldChange}`));
  }
  if (!hasFdr && !hasP) {
    checks.push(warn("thresholds_auditable", "未明确多重检验校正阈值（FDR 或 p 值），差异判定的统计口径不可审查"));
  } else {
    checks.push(
      pass(
        "thresholds_auditable",
        `统计阈值已明确：${hasFdr ? `FDR=${thresholds!.fdr}` : ""}${hasFdr && hasP ? "、" : ""}${hasP ? `p=${thresholds!.pValue}` : ""}`,
      ),
    );
    if (hasFdr && Number.isFinite(thresholds!.fdr) && (thresholds!.fdr! <= 0 || thresholds!.fdr! > 1)) {
      checks.push(fail("thresholds_fdr_range", `FDR 阈值必须在 (0,1]，当前 ${thresholds!.fdr}`));
    }
    if (hasP && Number.isFinite(thresholds!.pValue) && (thresholds!.pValue! <= 0 || thresholds!.pValue! >= 1)) {
      checks.push(fail("thresholds_pvalue_range", `p 值阈值必须在 (0,1)，当前 ${thresholds!.pValue}`));
    }
  }
  if (hasLfc && Number.isFinite(thresholds!.log2FoldChange) && thresholds!.log2FoldChange! < 0) {
    checks.push(fail("thresholds_lfc_range", `log2FoldChange 阈值不能为负，当前 ${thresholds!.log2FoldChange}`));
  }

  // --- no forced significance / PCA ------------------------------------
  const criteria = acceptanceCriteria ?? [];
  const FORCED_SIGNIFICANCE =
    /(必须|要求|应当|需要|仅当|只有)\s*(显著|有(统计学)?差异|检出(差异|显著)|p\s*(value|adj)?\s*[<≤]\s*0?\.?0*5)|显著(性)?\s*(作为|是|为)\s*(通过|达标|要求|门槛|硬性)|(差异|显著)\s*(必须|要求)|(?:FDR|adjusted\s*p|p[- ]?value|p值)\s*(?:<|<=|≤)\s*0?\.?\d+[^。；;]{0,24}(?:通过|达标|验收|门槛|作为标准|硬性)|\b(?:must|required|requires|should|need(?:s)? to)\b[^.!?;]{0,80}\b(?:detect|find|identify|obtain|produce|report)[^.!?;]{0,30}\b(?:significant|differentially expressed|statistically significant)\b|\b(?:must|required|requires|should|need(?:s)? to)\b[^.!?;]{0,80}\b(?:significant genes|statistically significant result)\b/i;
  const FORCED_PCA =
    /PCA\s*(必须|要求|应当|需要|应该).{0,10}(分离|分开|分群)|(必须|要求|应当|需要)\s*.{0,6}(组间分离|样本分离)|PCA[^。；;]{0,30}(分离|分开|分群)[^。；;]{0,20}(必须|要求|验收|通过|达标|门槛|作为)|\bPCA\b[^.!?;]{0,50}\b(?:must|required|requires|should|need(?:s)? to)\b[^.!?;]{0,35}\b(?:separate|separation|distinguish|cluster|form distinct groups)\b|\b(?:must|required|requires|should|need(?:s)? to)\b[^.!?;]{0,35}\b(?:separate|separation|distinguish|cluster|form distinct groups)\b[^.!?;]{0,35}\b(?:in|on|by)\s+(?:a\s+)?PCA\b/i;

  const forcedSig = criteria.filter((c) => FORCED_SIGNIFICANCE.test(c));
  const forcedPca = criteria.filter((c) => FORCED_PCA.test(c));

  if (criteria.length) {
    checks.push(warn("acceptance_criteria_review", "验收文本需要人工逐项审查；预设模式未命中不代表不存在强制显著性或 PCA 分离要求"));
  }

  if (forcedSig.length) {
    checks.push(
      fail(
        "no_forced_significance",
        `验收标准把「显著/有差异」当作硬性通过条件（${forcedSig.map((c) => `「${c}」`).join("、")}）。差异检测不应以“必须显著”为通过门槛，否则会诱导过拟合或伪造结果`,
      ),
    );
  } else {
    checks.push(pass("no_forced_significance", "未匹配已知的强制显著性模式；仍需人工审查完整验收文本"));
  }
  if (forcedPca.length) {
    checks.push(
      fail(
        "no_forced_pca",
        `验收标准把「PCA 组间分离」当作硬性通过条件（${forcedPca.map((c) => `「${c}」`).join("、")}）。PCA 分离不是普遍成立的设计检查，不能作为通过门槛`,
      ),
    );
  } else {
    checks.push(pass("no_forced_pca", "未匹配已知的强制 PCA 模式；仍需人工审查完整验收文本"));
  }

  return checks;
}

/**
 * Warnings require an explicit acknowledgement by check name. Acknowledging a
 * warning can never override a hard failure.
 */
export function designIsSubmittable(checks: DesignCheck[], acknowledgedWarnings: readonly string[] = []): boolean {
  const acknowledged = new Set(acknowledgedWarnings);
  return !checks.some((check) => check.status === "fail") &&
    checks.every((check) => check.status !== "warn" || acknowledged.has(check.name));
}

/** Collect the `fail` checks (the hard blockers), for surfacing to the user. */
export function designBlockers(checks: DesignCheck[]): DesignCheck[] {
  return checks.filter((c) => c.status === "fail");
}
