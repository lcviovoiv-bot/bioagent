import { classifyFailure } from "@/lib/hpc/log-diagnosis";
import { searchLessons } from "@/lib/ops/lessons";
import { AgentModelHttpError } from "@/lib/agent/model-http";

export type FailedJobSnapshot = {
  id: string;
  pipelineId: string;
  error: string;
  logTail: string;
  params: Record<string, unknown>;
  sampleCount?: number;
};

/** A sedimented failure lesson the diagnosis may lean on (L2 direct retrieval). */
export type SimilarLesson = {
  jobId: string;
  title: string;
  snippet: string;
};

/**
 * Historical failure lessons similar to this failure — the plan/debug roles'
 * direct window into the L1 lesson store, independent of the L3 param memory.
 *
 * The failing job's own lesson is excluded: it either doesn't exist yet (this
 * is the diagnosis that will write it) or is the very text being enriched.
 */
export function similarLessonsFor(failedJob: FailedJobSnapshot, limit = 3): SimilarLesson[] {
  return searchLessons(`${failedJob.error} ${failedJob.logTail}`.trim(), {
    pipelineId: failedJob.pipelineId,
    limit,
  })
    .filter((lesson) => lesson.jobId !== failedJob.id)
    .map((lesson) => ({
      jobId: lesson.jobId,
      title: lesson.title,
      snippet: lessonSnippet(lesson.markdown),
    }));
}

/** First content line of a lesson body, meta comment and headings stripped. */
function lessonSnippet(markdown: string, max = 160): string {
  const line = markdown
    .split(/\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("<!--") && !l.startsWith("#") && !l.startsWith("```"));
  return (line || markdown).replace(/\s+/g, " ").slice(0, max);
}

export type RevisionProposal = {
  pipelineId: string;
  params: Record<string, unknown>;
  sampleCount: number;
  reason: string;
  fromJobId: string;
  stepsHint: string[];
  /** Which engine produced the proposal — surfaced to the user for trust. */
  source?: "llm" | "rule";
};

const REVISE_RE =
  /失败|报错|日志|重试|再跑|再来一次|改参数|修订|修正|修一下|根据日志|retry|revise|failed/i;

export function isReviseIntent(query: string): boolean {
  return REVISE_RE.test(query);
}

/** Kept as its own constant so the HPC classifier can detect "no domain rule hit". */
const GENERIC_REASON = "已阅读任务日志，建议按修订参数重新确认后再跑。";

/** Deterministic rule-based diagnosis — always available, LLM-free fallback. */
export function diagnoseFailure(failedJob: FailedJobSnapshot): RevisionProposal {
  const blob = `${failedJob.error}\n${failedJob.logTail}`;
  const params = { ...failedJob.params };
  let sampleCount = failedJob.sampleCount ?? 6;
  let reason = GENERIC_REASON;
  const stepsHint: string[] = ["核对修订参数", "确认计划（才会预冻结）", "重新提交"];

  if (/每个分组至少 2 个样本/.test(blob)) {
    sampleCount = Math.max(6, sampleCount, 4);
    params.treatGroup = params.treatGroup || "treat";
    params.ctrlGroup = params.ctrlGroup || "ctrl";
    reason =
      "日志提示每个分组不足 2 个重复。已把样本数与 treat/ctrl 调回演示默认，请确认 metadata 分组后再次提交。";
  } else if (/metadata 需要 sample,group/.test(blob)) {
    reason = "metadata 缺少 sample,group 列。请上传标准 metadata 后再确认同一流程。";
  } else if (/counts 至少需要/.test(blob)) {
    reason = "counts 矩阵列不足。请上传 gene + 至少两列样本的 counts.tsv 后再确认。";
  } else if (/差异表需要 gene 与 log2FC/.test(blob)) {
    params.kind = "bar";
    reason = "火山图需要含 gene 与 log2FC 的差异表。已改为柱状图参数；若要做差异分析，请改走 Bulk RNA-Seq。";
    stepsHint.unshift("使用柱状图模板或改走 RNA-Seq");
  } else if (/unsupported pipeline|即将上线/.test(blob)) {
    reason = "该流程未开放或暂不可提交。请改用 Plot Agent 或 Bulk RNA-Seq。";
  }

  // L3 generic fallback: none of the domain rules above recognised this failure,
  // so fall through to the HPC error-pattern catalogue (OOM / timeout / missing
  // module / scheduler reject / segfault / ...). Deterministic only — no network.
  if (reason === GENERIC_REASON) {
    const diagnosis = classifyFailure({ error: failedJob.error, logTail: failedJob.logTail });
    if (diagnosis.category !== "unknown") {
      reason = `日志诊断为「${diagnosis.label}」（匹配规则 ${diagnosis.matchedPatterns.join("、")}）。${diagnosis.remediation}`;
      stepsHint.unshift(`处理${diagnosis.label}`);
      params.failureCategory = diagnosis.category;
      params.failurePatterns = diagnosis.matchedPatterns.join(",");
    }
  }

  params.revisedFromJobId = failedJob.id;
  params.revisionReason = reason;

  return {
    pipelineId: failedJob.pipelineId,
    params,
    sampleCount,
    reason,
    fromJobId: failedJob.id,
    stepsHint,
    source: "rule",
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * LLM-driven revision (BioMaster parity: "Revise plan").
 *
 * BioMaster lets the Plan agent rewrite a plan in natural language. BioGenius
 * previously only had the regex rules above, so a novel failure produced a
 * generic "check the params" reply. `diagnoseFailureWithLlm` asks the model to
 * read the failure evidence and propose a bounded parameter revision, then
 * validates the output and falls back to the deterministic rules on any error.
 * ──────────────────────────────────────────────────────────────────────────── */

/** Shape the LLM must return; kept deliberately narrow so it cannot invent a pipeline. */
type LlmRevision = {
  reason?: string;
  sampleCount?: number;
  params?: Record<string, unknown>;
  stepsHint?: string[];
};

/** Merge LLM params over the job's original params (LLM may only adjust, not drop keys). */
function mergeRevisedParams(
  original: Record<string, unknown>,
  revised: Record<string, unknown> | undefined,
  jobId: string,
  reason: string,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...original, ...(revised || {}) };
  merged.revisedFromJobId = jobId;
  merged.revisionReason = reason;
  merged.revisionSource = "llm";
  return merged;
}

/** Clamp to a sane positive integer so a hallucinated count cannot blow up cost. */
function clampSampleCount(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(200, Math.max(1, Math.round(n)));
}

/**
 * Ask the LLM to propose a bounded revision of a failed job.
 * Returns null when no key is configured or the model output is unusable, so
 * the caller can transparently fall back to `diagnoseFailure`.
 */
export async function diagnoseFailureWithLlm(
  failedJob: FailedJobSnapshot,
  opts: { apiKey?: string; baseUrl?: string; model?: string; userHint?: string; similarLessons?: SimilarLesson[]; signal?: AbortSignal } = {},
): Promise<RevisionProposal | null> {
  if (opts.signal?.aborted) throw new AgentModelHttpError("agent_model_request_aborted");
  const apiKey = opts.apiKey || process.env.DEEPSEEK_API_KEY || process.env.LLM_API_KEY || "";
  if (!apiKey) return null;

  const base = (opts.baseUrl || process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
  const model = opts.model || process.env.DEEPSEEK_MODEL || "deepseek-chat";
  const fallback = diagnoseFailure(failedJob);

  const system = [
    "你是智生云算的「修订计划」助手，属于四智能体流水线中的 Plan 角色。",
    "任务：阅读失败作业的证据，给出一次「有界」的参数修订建议——不要重开任务、不要更换流程管线（pipelineId 不可改）、不要伪造已执行或已扣费。",
    "只允许调整分析参数与样本数；若判断问题在输入数据本身，则在 reason 里明确说明需要用户补充什么。",
    "jobClassification 是确定性引擎给出的错误分类（可能为 null）。若非 null，你的诊断必须与之一致或更具体，不得推翻它。",
    "similarLessons 是同管线的历史失败复盘（可能为空）。与当前证据一致时可参考其结论与参数修正；与证据矛盾时以当前证据和 jobClassification 为准，不要照抄。",
    "严格只输出一个 JSON 对象，不要 markdown 代码围栏，不要额外解释。JSON 结构：",
    '{"reason": "一句话说明病因与修改理由（中文，面向研究者）", "sampleCount": <整数>, "params": {<要覆盖的参数字段>}, "stepsHint": ["下一步操作1","下一步操作2"]}',
    "stepsHint 按执行顺序逐条写，每条一句。不要用 markdown 表格把步骤堆在一起；若需要说明输入、参数或产出，写进对应那一条短句。",
  ].join("\n");

  const userPayload = {
    pipelineId: failedJob.pipelineId,
    error: failedJob.error.slice(0, 2000),
    logTail: failedJob.logTail.slice(-4000),
    currentParams: failedJob.params,
    currentSampleCount: failedJob.sampleCount ?? 6,
    userHint: opts.userHint || "",
    deterministicBaseline: { reason: fallback.reason, sampleCount: fallback.sampleCount },
    similarLessons: opts.similarLessons ?? [],
    // Deterministic engine result passed *into* the LLM so it refines rather
    // than re-derives the diagnosis (and cannot silently contradict it).
    jobClassification: (() => {
      const diagnosis = classifyFailure({ error: failedJob.error, logTail: failedJob.logTail });
      return diagnosis.category === "unknown"
        ? null
        : { category: diagnosis.category, label: diagnosis.label, patterns: diagnosis.matchedPatterns };
    })(),
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, controller.signal]) : controller.signal;
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      signal,
      redirect: "error",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: JSON.stringify(userPayload) },
        ],
      }),
    });

    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const raw = data.choices?.[0]?.message?.content?.trim();
    if (!raw) return null;

    // Tolerate a stray fenced block even though response_format should prevent it.
    const jsonText = raw.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const parsed = JSON.parse(jsonText) as LlmRevision;
    if (!parsed || typeof parsed !== "object") return null;

    const reason = (typeof parsed.reason === "string" && parsed.reason.trim()) || fallback.reason;
    const sampleCount = clampSampleCount(parsed.sampleCount, fallback.sampleCount);
    const params = mergeRevisedParams(failedJob.params, parsed.params, failedJob.id, reason);
    const stepsHint =
      Array.isArray(parsed.stepsHint) && parsed.stepsHint.length
        ? parsed.stepsHint.filter((s): s is string => typeof s === "string").slice(0, 5)
        : fallback.stepsHint;

    return {
      pipelineId: failedJob.pipelineId,
      params,
      sampleCount,
      reason,
      fromJobId: failedJob.id,
      stepsHint,
      source: "llm",
    };
  } catch {
    if (opts.signal?.aborted) throw new AgentModelHttpError("agent_model_request_aborted");
    // Network error / timeout / bad JSON — caller falls back to rules.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Preferred entry point: try the LLM, fall back to deterministic rules. */
export async function diagnoseFailurePreferred(
  failedJob: FailedJobSnapshot,
  opts: { apiKey?: string; baseUrl?: string; model?: string; userHint?: string; disableLlm?: boolean; signal?: AbortSignal } = {},
): Promise<RevisionProposal> {
  if (opts.signal?.aborted) throw new AgentModelHttpError("agent_model_request_aborted");
  // L2 direct retrieval: the matched historical lessons, independent of the
  // param memory below — computed once, shared by the LLM prompt and the rule
  // path's reason so both engines see the same prior experience.
  const similarLessons = similarLessonsFor(failedJob);

  let proposal: RevisionProposal;
  if (!opts.disableLlm && process.env.BIOGENIUS_CHAT_LLM !== "0") {
    proposal =
      (await diagnoseFailureWithLlm(failedJob, { ...opts, similarLessons })) ?? diagnoseFailure(failedJob);
  } else {
    proposal = diagnoseFailure(failedJob);
  }
  // L3 self-improvement: merge the remembered patch for this failure signature
  // (additive memory — a fresh, more specific diagnosis still wins per key).
  // Fallback signature so empty-error jobs (mock-adapter style failures) find
  // their remembered fix keyed from the log-tail-derived signature.
  try {
    const { failureSignatureWithFallback, tunedParamsFor } = await import("@/lib/ops/param-tune");
    const tune = await tunedParamsFor(
      failedJob.pipelineId,
      failureSignatureWithFallback(failedJob.error, failedJob.logTail),
    );
    if (tune) proposal = { ...proposal, params: { ...tune, ...proposal.params } };
  } catch {
    // Memory is best-effort; diagnosis must work without the DB layer.
  }
  // Surface the retrieved lessons on the proposal: the debug role now reads
  // prior postmortems directly, not only the patch they once produced.
  if (similarLessons.length && !proposal.reason.includes("历史失败复盘")) {
    const cited = similarLessons
      .slice(0, 2)
      .map((lesson) => `「${lesson.title}」(job ${lesson.jobId})`)
      .join("、");
    proposal = { ...proposal, reason: `${proposal.reason}（已参考历史失败复盘：${cited}）` };
  }
  return proposal;
}
