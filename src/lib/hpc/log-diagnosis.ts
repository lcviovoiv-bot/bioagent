/**
 * Generic HPC failure classification.
 *
 * The existing rule engine in `agent/revise.ts` recognises BioGenius' own
 * domain messages (sample groups, metadata columns, ...) but nothing about the
 * failure modes an actual cluster emits. This module supplies:
 *
 *   1. `classifyFailure` — deterministic, dependency-free pattern matching over
 *      a broad catalogue of HPC failure signatures (OOM, segfault, walltime,
 *      scheduler reject, singularity/docker breakage, missing modules, ...).
 *      Always available; this is what guarantees a useful answer offline.
 *   2. `classifyFailureWithLlm` — optional LLM pass for logs that match no
 *      known pattern. It may only pick from the categories below, so a bad or
 *      unavailable model can never invent a remediation we cannot act on.
 *
 * Layering rule: LLM is an *additive* lane on top of the deterministic engine,
 * never a replacement for it.
 */

export type FailureCategory =
  | "oom"
  | "timeout"
  | "resource_limit"
  | "segfault"
  | "dependency_missing"
  | "container_error"
  | "permission_error"
  | "input_missing"
  | "scheduler_error"
  | "gpu_error"
  | "network_error"
  | "disk_full"
  | "parameter_error"
  | "unknown";

export const FAILURE_CATEGORIES: FailureCategory[] = [
  "oom",
  "timeout",
  "resource_limit",
  "segfault",
  "dependency_missing",
  "container_error",
  "permission_error",
  "input_missing",
  "scheduler_error",
  "gpu_error",
  "network_error",
  "disk_full",
  "parameter_error",
  "unknown",
];

export function isFailureCategory(value: unknown): value is FailureCategory {
  return typeof value === "string" && (FAILURE_CATEGORIES as string[]).includes(value);
}

type Pattern = {
  /** Stable id, surfaced in the diagnosis so ops can grep for it. */
  id: string;
  category: FailureCategory;
  re: RegExp;
  /** Operator-facing next step; must be actionable, never speculative. */
  remediation: string;
  /** High = phrase is unambiguous (e.g. a kernel OOM kill line). */
  confidence: "high" | "medium";
};

/**
 * Catalogue order matters: earlier rows win when several patterns match, so
 * specific mechanisms are listed before generic ones (`disk full` before `io`).
 */
const PATTERNS: Pattern[] = [
  // ── Memory ────────────────────────────────────────────────────────────────
  {
    id: "oom_killed",
    category: "oom",
    // Linux OOM-killer and runtime allocation failures. The lookbehind keeps
    // "CUDA out of memory" in its own, more actionable GPU category.
    re: /(?<!cuda )(?<!gpu )out of memory|oom[- ]?killer|oom_kill|cgroup out of memory|memory cgroup out of memory|killed process \d+|java\.lang\.OutOfMemoryError|std::bad_alloc|MemoryError/i,
    remediation: "内存不足被系统终止：提高 memMb 或减少每任务样本量后重新提交。",
    confidence: "high",
  },
  {
    id: "sge_mem_limit",
    category: "oom",
    re: /exceeded .*memory limit|memory usage .*exceeded|vmem (limit|exceeded)/i,
    remediation: "超出队列内存上限：提高申请内存或分批处理后重新提交。",
    confidence: "high",
  },

  // ── Time ──────────────────────────────────────────────────────────────────
  {
    id: "walltime_exceeded",
    category: "timeout",
    // Real Slurm writes "CANCELLED DUE TO TIME LIMIT" (spaces, not underscores)
    // and "slurmstepd: error: ***": keep the prefix tolerant of the colon.
    re: /DUE[ _]TO[ _]TIME[ _]LIMIT|slurmstepd:\s*error:?[^\n]*TIME[ _]LIMIT|(walltime|wallclock|wall clock|time limit|maximum runtime)[^.\n]{0,60}(exceeded|expired|reached)|exceeded job (walltime|runtime)/i,
    remediation: "作业超时被调度器终止：提高 timeSec 或降低数据量后重新提交。",
    confidence: "high",
  },
  {
    id: "generic_timeout",
    category: "timeout",
    re: /\btimeout\b|timed out|ETIMEDOUT|read timeout|connection timeout/i,
    remediation: "任务超时：提高 timeSec，若为下载/网络步骤请检查远端连通性后重试。",
    confidence: "medium",
  },

  // ── Scheduler / allocation ────────────────────────────────────────────────
  {
    id: "scheduler_reject",
    category: "scheduler_error",
    re: /sbatch: error|sbatch: unrecognized option|invalid (queue|partition)|yhbatch: error|Batch job submission failed|Unable to allocate resources|Job dependency problem|Requested nodes? configuration is not available/i,
    remediation: "排队/资源申请被拒：检查队列名与 CPU/内存配额，调整为可用队列后重新提交。",
    confidence: "high",
  },
  {
    id: "job_cancelled",
    category: "scheduler_error",
    re: /job .*(cancelled|canceled) (by|at)|scancel|exited with exit code 1[0-9]{2}|DUE_TO_PREEMPTION|preempted/i,
    remediation: "作业被调度系统取消或抢占：确认是否需要更高优先级队列后重新提交。",
    confidence: "medium",
  },

  // ── Crashes ───────────────────────────────────────────────────────────────
  {
    id: "segfault",
    category: "segfault",
    re: /segmentation fault|segfault|SIGSEGV|core dumped|bus error|SIGBUS/i,
    remediation: "进程崩溃（段错误）：通常是程序版本或输入文件损坏，建议固定版本并检查输入完整性。",
    confidence: "high",
  },
  {
    id: "abort_signal",
    category: "segfault",
    re: /terminate called after throwing|aborted ?\(core dumped\)|SIGABRT|floating point exception/i,
    remediation: "进程异常终止：核对工具版本与输入文件是否匹配。",
    confidence: "medium",
  },

  // ── Dependency / environment ──────────────────────────────────────────────
  {
    id: "command_missing",
    category: "dependency_missing",
    re: /command not found|unknown command|No such file or directory: .*\/bin\/|which: no/i,
    remediation: "命令不存在：加载对应 module 或确认 conda 环境已激活后重试。",
    confidence: "high",
  },
  {
    id: "module_missing",
    category: "dependency_missing",
    re: /module: .*not found|Unable to locate a modulefile|Lmod has detected the following error|No module named|ModuleNotFoundError|ImportError|library not found for|there is no package called/i,
    remediation: "依赖缺失：加载/安装对应 module 或软件包（Python/R 库）后重新提交。",
    confidence: "high",
  },
  {
    id: "conda_env_missing",
    category: "dependency_missing",
    re: /condaEnvironmentNotFound|CondaEnvException|could not find conda environment|ResolvePackageNotFound|PackagesNotFoundError/i,
    remediation: "Conda 环境缺失或依赖解析失败：重建环境后重新提交。",
    confidence: "high",
  },
  {
    id: "shared_lib_missing",
    category: "dependency_missing",
    re: /error while loading shared libraries|lib\w+\.so[.\d]*: cannot open shared object|version `GLIBC_[\d.]+' not found/i,
    remediation: "动态库缺失/版本不符：统一运行镜像或 glibc 环境后重试。",
    confidence: "medium",
  },

  // ── Containers ────────────────────────────────────────────────────────────
  {
    id: "singularity_error",
    category: "container_error",
    re: /singularity (error|failed)|FATAL:\s+.*singularity|container.*failed to start|Mounting .* failed for SIF|overlay.*failed/i,
    remediation: "容器启动失败：检查 SIF 镜像路径与挂载目录权限后重新提交。",
    confidence: "high",
  },
  {
    id: "docker_error",
    category: "container_error",
    re: /docker: (Error|cannot)|permission denied while trying to connect to the Docker daemon|image .* not found|manifest unknown/i,
    remediation: "Docker 镜像不可用：确认镜像已拉取且守护进程可访问后重试。",
    confidence: "medium",
  },

  // ── GPU ───────────────────────────────────────────────────────────────────
  {
    id: "cuda_oom",
    category: "gpu_error",
    re: /CUDA out of memory|cupy.*out of memory|RuntimeError: CUDA error|cuDNN error|device-side assert triggered|NCCL error/i,
    remediation: "GPU 显存不足：减小 batch/模型规模，或改用更大显存的卡后重新提交。",
    confidence: "high",
  },
  {
    id: "gpu_unavailable",
    category: "gpu_error",
    re: /no CUDA-capable device|CUDA driver version is insufficient|GPU is not available|torch\.cuda\.is_available\(\) returned False/i,
    remediation: "未获得可用 GPU：确认已申请 GPU 队列并加载 CUDA 驱动后重试。",
    confidence: "medium",
  },

  // ── Filesystem / data ─────────────────────────────────────────────────────
  {
    id: "disk_full",
    category: "disk_full",
    re: /no space left on device|disk quota exceeded|write failed, file system is full|ENOSPC/i,
    remediation: "磁盘空间不足：清理工作目录或改用更大配额的存储后重新提交。",
    confidence: "high",
  },
  {
    id: "permission_denied",
    category: "permission_error",
    re: /permission denied|EACCES|read-only file system|operation not permitted|Operation not permitted/i,
    remediation: "权限不足：确认输入输出目录读写权限与所属项目一致后重试。",
    confidence: "high",
  },
  {
    id: "input_missing",
    category: "input_missing",
    re: /No such file or directory(?!.*\/bin\/)|FileNotFoundError|does not exist|ENOENT|Input file .* missing|not found: \S+\.(fastq|fq|bam|vcf|tsv|csv)/i,
    remediation: "输入文件缺失：重新上传数据或更正文件路径后再提交。",
    confidence: "medium",
  },

  // ── Network ───────────────────────────────────────────────────────────────
  {
    id: "download_failed",
    category: "network_error",
    re: /connection refused|network is unreachable|could not resolve host|SSL (handshake|certificate) (failure|problem)|Failed to connect to .* port|ECONNRESET/i,
    remediation: "网络不可达：集群通常无外网，请改用已下载的本地资源或走白名单代理。",
    confidence: "medium",
  },

  // ── Usage / parameters ────────────────────────────────────────────────────
  {
    id: "bad_argument",
    category: "parameter_error",
    re: /unrecognized option|invalid argument|illegal option|usage:|usage error|TypeError: .*takes|positional arguments/i,
    remediation: "参数不正确：按工具用法修正参数后重新提交。",
    confidence: "medium",
  },
];

const CATEGORY_LABEL: Record<FailureCategory, string> = {
  oom: "内存溢出 (OOM)",
  timeout: "运行超时",
  resource_limit: "资源超限",
  segfault: "进程崩溃",
  dependency_missing: "依赖缺失",
  container_error: "容器错误",
  permission_error: "权限错误",
  input_missing: "输入缺失",
  scheduler_error: "调度器错误",
  gpu_error: "GPU 错误",
  network_error: "网络错误",
  disk_full: "磁盘写满",
  parameter_error: "参数错误",
  unknown: "未分类",
};

export type FailureDiagnosis = {
  category: FailureCategory;
  label: string;
  confidence: "high" | "medium" | "low";
  /** Stable pattern ids that matched — useful for ops analytics. */
  matchedPatterns: string[];
  remediation: string;
  source: "rule" | "llm";
};

export type FailureEvidence = {
  error?: string;
  logTail?: string;
};

/**
 * Deterministic classification over combined evidence. Returns `unknown` (not
 * null) when nothing matches so callers always have a well-typed result.
 */
export function classifyFailure(evidence: FailureEvidence): FailureDiagnosis {
  const blob = `${evidence.error ?? ""}\n${evidence.logTail ?? ""}`;
  const matchedPatterns: string[] = [];
  let best: Pattern | null = null;

  for (const pattern of PATTERNS) {
    if (pattern.re.test(blob)) {
      matchedPatterns.push(pattern.id);
      if (!best || (best.confidence === "medium" && pattern.confidence === "high")) {
        best = pattern;
      }
    }
  }

  if (!best) {
    return {
      category: "unknown",
      label: CATEGORY_LABEL.unknown,
      confidence: "low",
      matchedPatterns: [],
      remediation: "未匹配已知错误模式，建议查看完整日志后修订参数重新提交。",
      source: "rule",
    };
  }

  return {
    category: best.category,
    label: CATEGORY_LABEL[best.category],
    confidence: best.confidence,
    matchedPatterns,
    remediation: best.remediation,
    source: "rule",
  };
}

/**
 * Optional LLM lane for logs that no deterministic pattern recognised.
 *
 * Guarantees, in order of importance:
 *   - Returns null unless a key is configured → offline behaviour unchanged.
 *   - The model may only choose from FAILURE_CATEGORIES; anything else is
 *     discarded so a hallucinated category cannot drive remediation.
 *   - Network failure / timeout / malformed JSON all collapse to null.
 */
export async function classifyFailureWithLlm(
  evidence: FailureEvidence,
  opts: { apiKey?: string; baseUrl?: string; model?: string } = {},
): Promise<FailureDiagnosis | null> {
  const apiKey = opts.apiKey || process.env.DEEPSEEK_API_KEY || process.env.LLM_API_KEY || "";
  if (!apiKey) return null;

  const base = (opts.baseUrl || process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
  const model = opts.model || process.env.DEEPSEEK_MODEL || "deepseek-chat";

  const system = [
    "你是智生云算的日志诊断助手。",
    `从下列固定类别中选择最匹配的一项：${FAILURE_CATEGORIES.join("、")}。`,
    "严格只输出一个 JSON 对象，不要 markdown 代码围栏：",
    '{"category": "<上述类别之一>", "remediation": "一句话修复建议（中文）"}',
    "无法确定时返回 category 为 unknown。",
  ].join("\n");

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          {
            role: "user",
            content: JSON.stringify({
              error: (evidence.error ?? "").slice(0, 1500),
              logTail: (evidence.logTail ?? "").slice(-4000),
            }),
          },
        ],
      }),
    }).finally(() => clearTimeout(timer));

    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const raw = data.choices?.[0]?.message?.content?.trim();
    if (!raw) return null;

    const jsonText = raw.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const parsed = JSON.parse(jsonText) as { category?: unknown; remediation?: unknown };
    if (!isFailureCategory(parsed.category)) return null;

    const remediation = typeof parsed.remediation === "string" ? parsed.remediation.trim() : "";
    return {
      category: parsed.category,
      label: CATEGORY_LABEL[parsed.category],
      confidence: "medium",
      matchedPatterns: [],
      remediation: remediation || CATEGORY_LABEL[parsed.category],
      source: "llm",
    };
  } catch {
    return null;
  }
}

/**
 * Preferred entry point: deterministic first, LLM only when the deterministic
 * engine found nothing AND a key is configured.
 */
export async function classifyFailurePreferred(
  evidence: FailureEvidence,
  opts: { apiKey?: string; baseUrl?: string; model?: string; disableLlm?: boolean } = {},
): Promise<FailureDiagnosis> {
  const rule = classifyFailure(evidence);
  if (rule.category !== "unknown") return rule;
  if (opts.disableLlm || process.env.BIOGENIUS_CHAT_LLM === "0") return rule;
  return (await classifyFailureWithLlm(evidence, opts)) ?? rule;
}
