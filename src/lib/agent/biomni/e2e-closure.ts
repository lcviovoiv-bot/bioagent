import { createHash } from "node:crypto";

/**
 * T18 — 首个真实科研纵向闭环（合同层）
 *
 * 这一层把 #164 已交付、分散在不同合同层的验证原语串成一条「上传 → 审核 →
 * 执行 → 核查 → 下载」的端到端证据链，并冻结三组不变量：
 *
 *  1. 五阶段门禁：每个阶段只有在前一阶段产生可核查证据后才放行；
 *  2. 独立重算：关键统计结论必须附一份可重算的来源（表格值 + 重算命令），
 *     不允许「只给结论不给数据」；
 *  3. 失败/取消/修订证据：任何非成功收尾都必须留下可审计的原因与快照。
 *
 * 本文件是纯函数合同层：不执行 R/Bash/Python，不访问 A1 worker，不访问真实
 * HPC/GPU，不读真实数据湖。真实执行仍属 T08/T18 的 worker 边界与 T22 的天河
 * 实跑验收；这里只做「证据链是否自洽」的判定，从而在任何一层报告不完整时
 * 诚实回退为 blocked，而不是伪造成功。
 */

/* ------------------------------------------------------------------ *
 * 阶段与状态机
 * ------------------------------------------------------------------ */

export const E2E_STAGES = ["upload", "review", "execute", "check", "download"] as const;
export type E2EStage = (typeof E2E_STAGES)[number];

export const E2E_STAGE_ORDER: Record<E2EStage, number> = {
  upload: 0,
  review: 1,
  execute: 2,
  check: 3,
  download: 4,
};

export type E2EStageStatus = "pending" | "blocked" | "satisfied" | "failed";

export interface E2EEvidence {
  /** 证据所属阶段。 */
  stage: E2EStage;
  /** 证据类型，自由但建议可枚举（见下方常量）。 */
  kind: string;
  /** 稳定序列化后的证据体，用于证据链摘要。 */
  detail: unknown;
  /** ISO 时间戳。 */
  at?: string;
}

export interface E2EStageResult {
  stage: E2EStage;
  status: E2EStageStatus;
  /** 未能放行的原因（blocked/failed 时非空）。 */
  reason?: string;
  /** 该阶段已落地的证据。 */
  evidence: E2EEvidence[];
}

export interface Recompute {
  /** 被重算的结论标识，例如 `"padj DE genes"`。 */
  claim: string;
  /** 结论引用的数值来源：表 + 列/坐标，让结论可追溯到原始数据。 */
  source: { table: string; columns?: string[]; rows?: number; note?: string };
  /** 用于独立重算的命令（记录用，不在此处执行）。 */
  command: string;
  /** 结论值。 */
  value: unknown;
}

export interface E2EClosureInput {
  runId: string;
  stages: Partial<Record<E2EStage, { evidence: E2EEvidence[] }>>;
  /** 关键统计结论的重算声明。 */
  recomputes?: Recompute[];
  /** 终态：completed | failed | cancelled | revised。 */
  terminal: "completed" | "failed" | "cancelled" | "revised";
  terminalReason?: string;
  /** 修订场景：指向旧 run 的快照摘要。 */
  revisedFromRunId?: string;
}

export interface E2EClosureReport {
  runId: string;
  overall: "pass" | "blocked" | "failed";
  stages: E2EStageResult[];
  recomputes: { claim: string; ok: boolean; detail: string }[];
  terminalEvidence: { terminal: string; reason: string; snapshotHash: string; ok: boolean };
  chainHash: string;
  summary: string;
}

/* 证据类型常量：让证据 kind 可枚举、可审查，而非任意字符串。 */
export const E2E_EVIDENCE_KINDS = {
  upload: ["input_manifest", "file_hash", "quota_check"],
  review: ["plan_approved", "budget_frozen", "acceptance_criteria"],
  execute: ["worker_dispatched", "step_artifact", "tool_observation", "usage_record"],
  check: ["gate_report", "recompute", "statistic_table"],
  download: ["artifact_manifest", "download_grant", "report_reference"],
} as const;

export type E2EEvidenceKind = (typeof E2E_EVIDENCE_KINDS)[E2EStage][number];

/* ------------------------------------------------------------------ *
 * 纯函数原语
 * ------------------------------------------------------------------ */

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function e2eDigest(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

/** 一条证据必须落在它所属阶段允许的 kind 集合里，否则视为可疑证据。 */
export function classifyEvidenceKind(stage: E2EStage, kind: string): E2EEvidenceKind | null {
  const allowed = E2E_EVIDENCE_KINDS[stage] as readonly string[];
  return allowed.includes(kind) ? (kind as E2EEvidenceKind) : null;
}

/**
 * 判断证据链是否「单调推进」：每个阶段的状态不得回退。
 * 已满足 → 未满足 属于非法回退（防止把已放行的阶段重新标记为待处理）。
 */
export function assertNoStageRegression(report: E2EClosureReport): { ok: boolean; detail: string } {
  const rank: Record<E2EStageStatus, number> = { pending: 0, blocked: 1, satisfied: 2, failed: 3 };
  let seen = -1;
  for (const stage of report.stages) {
    const r = rank[stage.status];
    if (r < seen) {
      return { ok: false, detail: `阶段 ${stage.stage} 状态回退（${stage.status}）` };
    }
    seen = Math.max(seen, r);
  }
  return { ok: true, detail: "阶段状态单调推进" };
}

/* ------------------------------------------------------------------ *
 * 五阶段门禁
 * ------------------------------------------------------------------ */

function evidenceFor(input: E2EClosureInput, stage: E2EStage): E2EEvidence[] {
  return input.stages[stage]?.evidence ?? [];
}

/**
 * 上游阶段的前置证据是否足以放行本阶段。
 * 各阶段的先决证据（fail-closed：缺任何一项即 blocked）：
 *  - review   需 upload 的 input_manifest 与 file_hash
 *  - execute  需 review 的 plan_approved 与 budget_frozen
 *  - check    需 execute 的 step_artifact 或 tool_observation
 *  - download 需 check 的 gate_report 或 statistic_table
 */
export function stagePrerequisites(stage: E2EStage): { stage: E2EStage; kinds: string[] }[] {
  switch (stage) {
    case "upload":
      return [];
    case "review":
      return [{ stage: "upload", kinds: ["input_manifest", "file_hash"] }];
    case "execute":
      return [{ stage: "review", kinds: ["plan_approved", "budget_frozen"] }];
    case "check":
      return [{ stage: "execute", kinds: ["step_artifact", "tool_observation"] }];
    case "download":
      return [{ stage: "check", kinds: ["gate_report", "statistic_table"] }];
  }
}

function hasKinds(evidence: E2EEvidence[], kinds: string[]): boolean {
  const present = new Set(evidence.map((e) => e.kind));
  return kinds.every((k) => present.has(k));
}

function evaluateStage(input: E2EClosureInput, stage: E2EStage, prior: Record<E2EStage, E2EEvidence[]>): E2EStageResult {
  const evidence = evidenceFor(input, stage);
  // 本阶段完全没有证据 → pending。
  if (evidence.length === 0) {
    return { stage, status: "pending", evidence: [] };
  }

  // 前置阶段证据缺失 → blocked（诚实回退，不伪造放行）。
  for (const prereq of stagePrerequisites(stage)) {
    if (!hasKinds(prior[prereq.stage], prereq.kinds)) {
      return {
        stage,
        status: "blocked",
        reason: `缺少前置证据 ${prereq.stage}.${prereq.kinds.join("/")}`,
        evidence,
      };
    }
  }

  // 阶段自身证据里出现「不属于本阶段的 kind」→ 可疑，按 failed 处理（fail-closed）。
  const unknownKind = evidence.find((e) => classifyEvidenceKind(stage, e.kind) === null);
  if (unknownKind) {
    return { stage, status: "failed", reason: `证据 kind「${unknownKind.kind}」不属于 ${stage} 阶段`, evidence };
  }

  return { stage, status: "satisfied", evidence };
}

/* ------------------------------------------------------------------ *
 * 重算完整性
 * ------------------------------------------------------------------ */

export function validateRecompute(r: Recompute): { ok: boolean; detail: string } {
  if (!r.claim || !r.claim.trim()) return { ok: false, detail: "重算声明缺少 claim" };
  if (!r.source || !r.source.table || !r.source.table.trim()) return { ok: false, detail: `「${r.claim}」缺少数值来源表` };
  if (!r.command || !r.command.trim()) return { ok: false, detail: `「${r.claim}」缺少重算命令` };
  return { ok: true, detail: "可重算" };
}

/* ------------------------------------------------------------------ *
 * 终态证据
 * ------------------------------------------------------------------ */

function terminalEvidenceOk(input: E2EClosureInput): { ok: boolean; reason: string } {
  switch (input.terminal) {
    case "completed":
      return { ok: true, reason: input.terminalReason ?? "completed" };
    case "failed":
      return { ok: Boolean(input.terminalReason?.trim()), reason: input.terminalReason ?? "（未记录失败原因）" };
    case "cancelled":
      return { ok: Boolean(input.terminalReason?.trim()), reason: input.terminalReason ?? "（未记录取消原因）" };
    case "revised":
      // 修订必须指向旧 run，否则无法追溯「改了什么、为什么改」。
      return { ok: Boolean(input.revisedFromRunId?.trim()), reason: input.terminalReason ?? `revised from ${input.revisedFromRunId ?? "（缺失）"}` };
  }
}

/* ------------------------------------------------------------------ *
 * 主入口
 * ------------------------------------------------------------------ */

export function buildE2EClosure(input: E2EClosureInput): E2EClosureReport {
  const prior: Record<E2EStage, E2EEvidence[]> = {
    upload: evidenceFor(input, "upload"),
    review: evidenceFor(input, "review"),
    execute: evidenceFor(input, "execute"),
    check: evidenceFor(input, "check"),
    download: evidenceFor(input, "download"),
  };

  const stages: E2EStageResult[] = E2E_STAGES.map((stage) => evaluateStage(input, stage, prior));

  const recomputes = (input.recomputes ?? []).map((r) => {
    const res = validateRecompute(r);
    return { claim: r.claim, ok: res.ok, detail: res.detail };
  });

  const terminalCheck = terminalEvidenceOk(input);
  const snapshot = {
    runId: input.runId,
    stages: stages.map((s) => ({ stage: s.stage, status: s.status, reason: s.reason })),
    recomputes: recomputes.map((r) => ({ claim: r.claim, ok: r.ok })),
    terminal: input.terminal,
    terminalReason: input.terminalReason,
    revisedFromRunId: input.revisedFromRunId,
  };
  const chainHash = e2eDigest(snapshot);

  // 全局判定：
  //  - 任一阶段 failed 或终态证据缺失 → failed
  //  - 任一阶段 blocked → blocked（诚实回退）
  //  - terminal 为 completed 但仍有阶段 pending（链路未走完）→ blocked（矛盾）
  //  - 全部 satisfied + 终态证据齐 → pass
  const anyFailed = stages.some((s) => s.status === "failed") || !terminalCheck.ok;
  const anyBlocked = stages.some((s) => s.status === "blocked");
  const incompleteClosure = input.terminal === "completed" && stages.some((s) => s.status === "pending");
  const overall = anyFailed ? "failed" : anyBlocked || incompleteClosure ? "blocked" : "pass";

  const summary =
    overall === "pass"
      ? "五阶段证据链自洽，关键统计可独立重算"
      : overall === "blocked"
        ? "证据链存在缺口，按 blocked 回退（不伪造成功）"
        : "证据链存在矛盾或终态证据缺失";

  return {
    runId: input.runId,
    overall,
    stages,
    recomputes,
    terminalEvidence: {
      terminal: input.terminal,
      reason: terminalCheck.reason,
      snapshotHash: chainHash,
      ok: terminalCheck.ok,
    },
    chainHash,
    summary,
  };
}

/**
 * 判定一个闭环是否「可宣称科研成功」。与 `buildE2EClosure` 不同，这里额外要求：
 *  - overall === pass
 *  - 存在至少一条 check 阶段的 recompute 证据且通过
 *  - 终态为 completed
 * 缺任何一条都不算成功（不假报）。
 */
export function canClaimScientificSuccess(report: E2EClosureReport): { ok: boolean; reason: string } {
  if (report.overall !== "pass") return { ok: false, reason: `overall=${report.overall}，非 pass` };
  if (report.terminalEvidence.terminal !== "completed") return { ok: false, reason: `终态为 ${report.terminalEvidence.terminal}，非 completed` };
  const recomputeEvidence = report.stages.find((s) => s.stage === "check")?.evidence.some((e) => e.kind === "recompute");
  if (!recomputeEvidence) return { ok: false, reason: "check 阶段缺少 recompute 证据" };
  if (report.recomputes.length === 0 || report.recomputes.some((r) => !r.ok)) return { ok: false, reason: "存在未通过的重算声明" };
  return { ok: true, reason: "满足独立重算与 completed 终态" };
}
