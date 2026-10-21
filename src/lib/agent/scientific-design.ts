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

/** Parse an R-style formula into its main-effect factors. */
function parseFormula(formula: string): { ok: boolean; factors: string[]; hasInteraction: boolean } {
  const s = formula.trim();
  if (!s.startsWith("~")) return { ok: false, factors: [], hasInteraction: false };
  const rhs = s.slice(1).trim();
  if (!rhs) return { ok: false, factors: [], hasInteraction: false };
  const hasInteraction = /[*:]/.test(rhs);
  const factors = rhs
    .split(/[*+:]/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (!factors.length) return { ok: false, factors: [], hasInteraction };
  return { ok: true, factors, hasInteraction };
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
    checks.push(fail("formula_parse", `设计公式「${formula}」无法解析（应为 ~ factor + factor 形式）`));
  } else {
    checks.push(pass("formula_parse", `设计公式 ${formula}`));
    for (const f of parsed.factors) {
      if (!FACTOR_NAME.test(f)) {
        checks.push(fail("formula_factor_name", `因子名「${f}」含非法字符`));
      }
    }
    if (parsed.hasInteraction) {
      checks.push(
        warn("formula_interaction", `设计含交互项（* 或 :），超出本检查器的满秩/配对自动判定范围，需人工确认`),
      );
    }
  }

  // --- samples ----------------------------------------------------------
  const ids = samples.map((s) => s.sampleId);
  if (new Set(ids).size !== ids.length) {
    checks.push(fail("sample_ids_unique", "样本 ID 重复"));
  } else if (ids.length) {
    checks.push(pass("sample_ids_unique", `${ids.length} 个样本 ID 唯一`));
  }

  const missingCondition = samples.filter((s) => !s.condition?.trim());
  if (missingCondition.length) {
    checks.push(fail("condition_present", `${missingCondition.length} 个样本缺少 condition`));
  } else {
    checks.push(pass("condition_present", "所有样本都有 condition"));
  }

  const conditionCounts = new Map<string, number>();
  for (const s of samples) conditionCounts.set(s.condition, (conditionCounts.get(s.condition) ?? 0) + 1);
  const underReplicated = [...conditionCounts.entries()].filter(([, n]) => n < 2);
  if (underReplicated.length) {
    checks.push(
      fail(
        "min_replicates",
        `以下 condition 样本数 < 2（无法估计组内方差）：${underReplicated.map(([c, n]) => `${c}(${n})`).join("、")}`,
      ),
    );
  } else if (conditionCounts.size > 0) {
    checks.push(pass("min_replicates", `各组样本数：${[...conditionCounts.entries()].map(([c, n]) => `${c}=${n}`).join("、")}`));
  }

  // Formula factors must exist as (non-empty) columns on the samples.
  if (parsed.ok) {
    const absent = parsed.factors.filter((f) => samples.some((s) => s[f] === undefined || s[f] === ""));
    if (absent.length) {
      checks.push(fail("formula_factors_present", `设计因子在样本注释中缺失：${absent.join("、")}`));
    } else {
      checks.push(pass("formula_factors_present", `设计因子齐全：${parsed.factors.join("、")}`));
    }
  }

  // --- paired / repeated measure ---------------------------------------
  const subjectConditions = new Map<string, Set<string>>();
  for (const s of samples) {
    if (!s.subjectId) continue;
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

  // --- confounding (rank deficiency) ------------------------------------
  const hasBatch = samples.some((s) => s.batch);
  if (hasBatch) {
    // batch → condition must not be a bijection when both have > 1 level.
    const batchToCondition = new Map<string, string>();
    let batchIsFunction = true;
    for (const s of samples) {
      if (!s.batch) continue;
      if (batchToCondition.has(s.batch) && batchToCondition.get(s.batch) !== s.condition) {
        batchIsFunction = false;
        break;
      }
      batchToCondition.set(s.batch, s.condition);
    }
    const conditionToBatch = new Map<string, string>();
    let conditionIsFunction = true;
    for (const s of samples) {
      if (!s.batch) continue;
      if (conditionToBatch.has(s.condition) && conditionToBatch.get(s.condition) !== s.batch) {
        conditionIsFunction = false;
        break;
      }
      conditionToBatch.set(s.condition, s.batch);
    }
    const confounded =
      batchToCondition.size > 1 && conditionToBatch.size > 1 && batchIsFunction && conditionIsFunction;
    checks.push(
      confounded
        ? fail(
            "confounded_batch",
            "batch 与 condition 完全共线（每个 batch 只对应一个 condition，反之亦然），设计矩阵不满秩，批次效应无法与处理效应区分",
          )
        : pass("confounded_batch", "batch 与 condition 未完全共线"),
    );
  } else {
    checks.push(pass("confounded_batch", "无 batch 因子，无需共线性检查"));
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
  if (!hasFdr && !hasP) {
    checks.push(warn("thresholds_auditable", "未明确多重检验校正阈值（FDR 或 p 值），差异判定的统计口径不可审查"));
  } else {
    checks.push(
      pass(
        "thresholds_auditable",
        `统计阈值已明确：${hasFdr ? `FDR=${thresholds!.fdr}` : ""}${hasFdr && hasP ? "、" : ""}${hasP ? `p=${thresholds!.pValue}` : ""}`,
      ),
    );
    if (hasFdr && (thresholds!.fdr! <= 0 || thresholds!.fdr! > 1)) {
      checks.push(fail("thresholds_fdr_range", `FDR 阈值必须在 (0,1]，当前 ${thresholds!.fdr}`));
    }
    if (hasP && (thresholds!.pValue! <= 0 || thresholds!.pValue! >= 1)) {
      checks.push(fail("thresholds_pvalue_range", `p 值阈值必须在 (0,1)，当前 ${thresholds!.pValue}`));
    }
  }
  if (hasLfc && thresholds!.log2FoldChange! < 0) {
    checks.push(fail("thresholds_lfc_range", `log2FoldChange 阈值不能为负，当前 ${thresholds!.log2FoldChange}`));
  }

  // --- no forced significance / PCA ------------------------------------
  const criteria = acceptanceCriteria ?? [];
  const FORCED_SIGNIFICANCE =
    /(必须|要求|应当|需要)\s*(显著|有(统计学)?差异|检出(差异|显著)|p\s*(value|adj)?\s*[<≤]\s*0?\.?0*5)|显著(性)?\s*(作为|是|为)\s*(通过|达标|要求|门槛|硬性)|(差异|显著)\s*(必须|要求)/i;
  const FORCED_PCA =
    /PCA\s*(必须|要求|应当|需要|应该).{0,10}(分离|分开|分群)|(必须|要求|应当|需要)\s*.{0,6}(组间分离|样本分离)/i;

  const forcedSig = criteria.filter((c) => FORCED_SIGNIFICANCE.test(c));
  const forcedPca = criteria.filter((c) => FORCED_PCA.test(c));

  if (forcedSig.length) {
    checks.push(
      fail(
        "no_forced_significance",
        `验收标准把「显著/有差异」当作硬性通过条件（${forcedSig.map((c) => `「${c}」`).join("、")}）。差异检测不应以“必须显著”为通过门槛，否则会诱导过拟合或伪造结果`,
      ),
    );
  } else {
    checks.push(pass("no_forced_significance", "验收标准未要求“必须显著”"));
  }
  if (forcedPca.length) {
    checks.push(
      fail(
        "no_forced_pca",
        `验收标准把「PCA 组间分离」当作硬性通过条件（${forcedPca.map((c) => `「${c}」`).join("、")}）。PCA 分离不是普遍成立的设计检查，不能作为通过门槛`,
      ),
    );
  } else {
    checks.push(pass("no_forced_pca", "验收标准未要求“PCA 必须分离”"));
  }

  return checks;
}

/** Convenience: is a design free of hard `fail` checks? */
export function designIsSubmittable(checks: DesignCheck[]): boolean {
  return !checks.some((c) => c.status === "fail");
}

/** Collect the `fail` checks (the hard blockers), for surfacing to the user. */
export function designBlockers(checks: DesignCheck[]): DesignCheck[] {
  return checks.filter((c) => c.status === "fail");
}
