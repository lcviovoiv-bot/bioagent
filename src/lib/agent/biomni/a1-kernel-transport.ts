import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { prisma } from "@/lib/db";
import { blobPath } from "@/lib/files";
import type { A1Event } from "./a1-loop";
import { upstreamExecTimeoutMs } from "./upstream-config";

/**
 * Client for the flag-gated upstream A1 kernel SSE turn route.
 *
 * The route is implemented by services/biomni-worker/a1_kernel_server.py and
 * emits the existing browser A1StreamEvent shape:
 *   event: a1    {type:"thinking"|"execute"|"observation"|"solution"|"parse_error", round, ...}
 *   event: reply {reply}
 *   event: done  {conversationId, mode, turnId, rounds, reply}
 *   event: error {code, message, retryable}
 *
 * Nothing here is enabled by default. kernelA1Enabled() is true only when
 * BIOMNI_A1_KERNEL is explicitly upstream/1/true/biomni-a1-upstream.
 */

export type KernelA1TransportConfig = {
  baseUrl: string;
  token: string;
  timeoutMs: number;
};

export type KernelA1TurnInput = {
  query: string;
  conversationId: string;
  history: { role: "user" | "assistant"; content: string }[];
  /** Optional caller-owned id for DELETE/GET correlation (tests, live smoke). */
  turnId?: string;
  /**
   * A5-b: names of the input files staged for this turn. The kernel prunes the
   * conversation data lake to exactly this set before the turn, so a previous
   * turn's upload can never be seen by this one.
   */
  inputFiles?: string[];
  /**
   * 项目设置（Settings → Projects）渲染成的一块文本，追加在系统提示末尾。
   * 空串 / 缺省表示这个项目没有设置。内核侧只做总长护栏，措辞归 web 端。
   */
  projectContext?: string;
  /**
   * 项目自动附加的技能 slug：内核把它们连同部署级技能一起落到
   * `./skills/<slug>/`，提示词里点名但文件不存在时模型只会空转。
   */
  projectSkills?: string[];
  onEvent?: (event: A1Event) => void;
  signal?: AbortSignal;
  /** Client-side deadline; defaults to the transport config (15 minutes). */
  timeoutMs?: number;
  /** Test seams. Production uses global fetch and process.env. */
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  config?: KernelA1TransportConfig;
};

export type KernelA1TurnResult = {
  reply: string;
  events: A1Event[];
  rounds: number;
  turnId: string;
};

export const A1_KERNEL_PROVIDER_INSUFFICIENT_BALANCE = "a1_kernel_provider_insufficient_balance";
const PROVIDER_BALANCE_MESSAGE = "The research model service has insufficient balance.";

export class KernelA1Error extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly aborted: boolean;

  constructor(code: string, message: string, retryable = false, aborted = false) {
    super(message);
    this.name = "KernelA1Error";
    this.code = code;
    this.retryable = retryable;
    this.aborted = aborted;
  }
}

const KERNEL_VALUES = new Set(["upstream", "1", "true", "biomni-a1-upstream"]);

/** A5-b: chunk size kept well under the kernel's 1 MiB JSON body cap. */
export const KERNEL_INPUT_CHUNK_BYTES = 512 * 1024;
/** A5-b: server-side per-file cap; the kernel enforces the same ceiling. */
export const KERNEL_INPUT_MAX_BYTES = 64 * 1024 * 1024;
/**
 * Biomni parity: 1 MiB is the ceiling for *inlining* a file's bytes into a
 * prompt or job payload (`_serialize_job_input` base64-inlines a file and
 * refuses above 1 MiB, telling the user to place it under `/mnt/results/` or
 * `/mnt/user-uploads/` instead). A file that already lives in the execution
 * environment is referenced by path and is not subject to that number.
 * Staging here is the path-reference equivalent: bytes are uploaded once into
 * the conversation's kernel directory and the turn only names the basenames,
 * so the applicable ceiling is the kernel's own per-file cap, not 1 MiB.
 */
export const KERNEL_INLINE_INPUT_MAX_BYTES = 1024 * 1024;

/** Default is off; only an explicit env value selects the kernel. */
export function kernelA1Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.BIOMNI_A1_KERNEL?.trim().toLowerCase();
  return value !== undefined && KERNEL_VALUES.has(value);
}

/**
 * Resolve the kernel route URL/token. The kernel-specific names win; the
 * existing strict-worker names are accepted so one worker deployment can serve
 * both transports during the rollout.
 */
export function kernelA1Config(env: NodeJS.ProcessEnv = process.env): KernelA1TransportConfig | undefined {
  const rawUrl = env.BIOMNI_A1_KERNEL_URL?.trim() || env.BIOMNI_A1_CHAT_URL?.trim();
  const token = env.BIOMNI_A1_KERNEL_TOKEN?.trim() || env.BIOMNI_A1_CHAT_TOKEN?.trim();
  if (!rawUrl || !token || token.length < 32) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
  // 超时口径按上游 `BiomniConfig.timeout_seconds`（单次代码执行，默认 600s）。
  // 本平台原有的两个毫秒级 env 作为显式覆盖保留：设了就赢，不设就走上游口径。
  const upstreamTimeoutMs = upstreamExecTimeoutMs(env);
  const configured = Number(env.BIOMNI_A1_KERNEL_TIMEOUT_MS || env.BIOMNI_A1_CHAT_TIMEOUT_MS || upstreamTimeoutMs);
  const timeoutMs = Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : upstreamTimeoutMs;
  return {
    baseUrl: parsed.toString().replace(/\/+$/, ""),
    token,
    timeoutMs,
  };
}

/**
 * Per-turn staging ceiling. It defaults to the kernel's own per-file cap
 * (`KERNEL_INPUT_MAX_BYTES`, A5-b), because staging uploads the bytes into the
 * conversation directory and the turn only passes basenames — the same shape as
 * Biomni's mount-path reference. Biomni's 1 MiB is an *inline* ceiling and
 * applies to `KERNEL_INLINE_INPUT_MAX_BYTES` below, not here. Operators can
 * lower it with BIOMNI_A1_KERNEL_INPUT_MAX_BYTES; the value is clamped to the
 * server cap. Files above the ceiling are reported to the model and the user
 * instead of being dropped silently.
 */
export const DEFAULT_KERNEL_INPUT_MAX_BYTES = KERNEL_INPUT_MAX_BYTES;

export function kernelInputMaxBytes(env: NodeJS.ProcessEnv = process.env): number {
  // One shared rule with services/biomni-worker/a1_kernel_server.py, because
  // both processes read the same BIOMNI_A1_KERNEL_INPUT_MAX_BYTES: the value
  // must be plain decimal digits. Anything else is ignored (the 64 MiB cap
  // still applies) and a value above the cap is clamped, never raised. Before
  // this, the kernel refused to start on a value the client silently ignored,
  // so one typo could take the kernel down while the app kept running.
  const raw = env.BIOMNI_A1_KERNEL_INPUT_MAX_BYTES?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_KERNEL_INPUT_MAX_BYTES;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) return DEFAULT_KERNEL_INPUT_MAX_BYTES;
  return Math.min(value, KERNEL_INPUT_MAX_BYTES);
}

/**
 * Why a selected input did not reach the execution environment.
 *
 * - `too_large`: over this turn's ceiling; the user has to split or subset it.
 * - `upload_failed`: the chunked upload did not complete (network/kernel 5xx).
 * - `verify_failed`: the bytes no longer match the stored sha256.
 * - `invalid_name`: the sanitized name cannot be a kernel data_lake entry.
 */
export type KernelSkippedReason = "too_large" | "upload_failed" | "verify_failed" | "invalid_name";

/** One selected input that could not be loaded, with the reason to report. */
export type KernelSkippedInput = {
  name: string;
  size: number;
  reason: KernelSkippedReason;
};

export type KernelStagedInputs = {
  /** Sanitized file names actually copied into the kernel data_lake. */
  staged: string[];
  sources: { id: string; name: string; mountedAs: string }[];
  /** Selected inputs that were not loaded; never silently discarded. */
  skipped: KernelSkippedInput[];
  /** Ceiling used for this turn (bytes). */
  maxBytes: number;
};

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${bytes} B`;
}

/**
 * Filename mention match used only when the turn carries no attachment IDs.
 * Extensions are ignored so "airway_metadata" still finds airway_metadata.csv.
 */
function mentionsFileWithoutExtension(query: string, name: string): boolean {
  const base = name.toLowerCase();
  const stem = base.replace(/\.[a-z0-9]+$/i, "");
  return (base.length > 2 && query.includes(base)) || (stem.length > 2 && query.includes(stem));
}

function usableFallbackInput(file: { size: bigint | number; kind: string }): boolean {
  return Number(file.size) > 0 && file.kind !== "output" && file.kind !== "plot";
}

/**
 * Copy this turn's inputs into the upstream A1 kernel work_dir's
 * biomni_data/data_lake. The upstream A1 source then discovers them with its
 * normal data_lake prompt; no /inputs or artifact contract is used.
 *
 * A5-b: files are staged into the conversation's own subtree
 * (`conversations/<conversationId>/...`), so two conversations never share a
 * data lake; the turn request then names exactly these files and the kernel
 * prunes everything else before it builds the prompt.
 *
 * A5-a: the chat send carries the project-file IDs of the uploads the user
 * attached to *this* message, and those IDs are the only candidates. Selection
 * used to fall back to the project's newest inputs, so a parallel
 * conversation's upload (or a stale demo file) silently became this turn's
 * data. Without attachments the only fallback is a filename mention in the
 * message (extension-insensitive); there is deliberately no "newest files"
 * fallback. A selected file above the size ceiling is returned in `skipped`
 * (with the limit) so the facts block and the answer can say it was not
 * loaded.
 */
export async function stageKernelProjectFiles(
  projectId: string,
  options?: { query?: string; attachmentIds?: string[]; conversationId?: string; fetchImpl?: typeof fetch },
): Promise<KernelStagedInputs> {
  const maxBytes = kernelInputMaxBytes();
  const empty: KernelStagedInputs = { staged: [], sources: [], skipped: [], maxBytes };
  const config = kernelA1Config();
  if (!config) {
    // Observability only: an unconfigured transport used to return an empty
    // staging with no trace at all, which is indistinguishable from "this turn
    // had no attachments".
    console.error("a1_kernel_transport_unconfigured", { projectId });
    return empty;
  }
  const conversationId = options?.conversationId;
  if (!conversationId) throw new Error("a1_kernel_input_conversation_missing");
  const select = { id: true, name: true, relPath: true, sha256: true, size: true, kind: true, createdAt: true } as const;
  const attachmentIds = [...new Set((options?.attachmentIds ?? []).filter((id) => typeof id === "string" && id.length > 0))];

  let selected: Array<{
    id: string;
    name: string;
    relPath: string;
    sha256: string;
    size: bigint | number;
    kind: string;
    createdAt: Date;
  }>;
  if (attachmentIds.length) {
    // The user explicitly attached these files to this message: use them and
    // nothing else. A missing/foreign ID simply does not resolve (ownership is
    // enforced by the projectId filter), and we never substitute other files.
    const attached = await prisma.projectFile.findMany({
      where: { projectId, id: { in: attachmentIds } },
      select,
    });
    selected = attached.filter((file) => Number(file.size) > 0);
  } else {
    const files = await prisma.projectFile.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: 40,
      select,
    });
    const query = (options?.query || "").toLowerCase();
    selected = query
      ? files.filter((file) => usableFallbackInput(file) && mentionsFileWithoutExtension(query, file.name))
      : [];
    selected = selected.slice(0, 3);
  }

  const staged: string[] = [];
  const sources: KernelStagedInputs["sources"] = [];
  // The worker accepts flat ASCII names. Keep unique compatible names and give
  // other inputs an opaque per-record alias, including colliding file names.
  const occupied = new Set(selected.map(file => file.name.toLowerCase()));
  const seen = new Set<string>();
  const skipped: KernelSkippedInput[] = [];
  for (const file of selected) {
    const size = Number(file.size);
    if (size > maxBytes) {
      skipped.push({ name: file.name, size, reason: "too_large" });
      continue;
    }
    // One bad file must not erase the others: a failed chunk upload used to
    // throw out of this loop and the caller's catch turned the whole turn into
    // `staged: []`, so every other input vanished with no notice.
    let mountedAs = file.name;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(mountedAs) || seen.has(mountedAs.toLowerCase())) {
      const extension = file.name.match(/\.[A-Za-z0-9]{1,12}$/)?.[0] ?? "";
      const key = createHash("sha256").update(file.id).digest("hex").slice(0, 16);
      let suffix = 0;
      do {
        mountedAs = "input-" + key + (suffix ? "-" + suffix : "") + extension;
        suffix++;
      } while (occupied.has(mountedAs.toLowerCase()));
      occupied.add(mountedAs.toLowerCase());
    }
    seen.add(mountedAs.toLowerCase());
    const result = await stageOneKernelInput(
      config,
      conversationId,
      { name: mountedAs, size, sha256: file.sha256 },
      () => readFile(blobPath(file.relPath.split("/"))),
      { fetchImpl: options?.fetchImpl },
    );
    if (result.status === "staged") {
      staged.push(result.name);
      sources.push({ id: file.id, name: file.name, mountedAs: result.name });
    } else skipped.push({ name: file.name, size, reason: result.reason });
  }
  if (!staged.length) {
    // Observability only: zero staged is legitimate, but it used to leave no
    // trace. requested>0 with selected=0 means the project/ID filter matched
    // nothing; selected>0 means every selected file failed to stage.
    console.error("a1_kernel_staged_zero", {
      projectId,
      requested: attachmentIds.length,
      selected: selected.length,
      skipped: skipped.length,
    });
  }
  return { staged, sources, skipped, maxBytes };
}

/**
 * Stage exactly one input. Returns a skipped reason instead of throwing, so the
 * caller can report this file and keep the rest of the turn's inputs.
 */
export async function stageOneKernelInput(
  config: KernelA1TransportConfig,
  conversationId: string,
  input: { name: string; size: number; sha256: string },
  readBytes: () => Promise<Buffer>,
  options?: { fetchImpl?: typeof fetch; chunkBytes?: number },
): Promise<{ status: "staged"; name: string } | { status: "skipped"; reason: KernelSkippedReason }> {
  const name = input.name.replace(/[^A-Za-z0-9._-]/g, "_");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name)) return { status: "skipped", reason: "invalid_name" };
  let bytes: Buffer;
  try {
    bytes = await readBytes();
  } catch {
    return { status: "skipped", reason: "upload_failed" };
  }
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== input.sha256) return { status: "skipped", reason: "verify_failed" };
  try {
    await uploadKernelInputBytes(config, conversationId, name, bytes, options);
  } catch {
    return { status: "skipped", reason: "upload_failed" };
  }
  return { status: "staged", name };
}

/**
 * A5-b: upload one staged input in chunks (the kernel publishes the final file
 * only after the whole-file sha256 matches, so a turn never sees a partial
 * upload). Exported for a direct unit test; production goes through
 * `stageKernelProjectFiles`.
 */
export async function uploadKernelInputBytes(
  config: KernelA1TransportConfig,
  conversationId: string,
  name: string,
  bytes: Buffer,
  options?: { fetchImpl?: typeof fetch; chunkBytes?: number },
): Promise<void> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name)) throw new Error("a1_kernel_input_name_invalid");
  if (bytes.byteLength <= 0) throw new Error("a1_kernel_input_empty");
  if (bytes.byteLength > KERNEL_INPUT_MAX_BYTES) throw new Error("a1_kernel_input_too_large");
  const fetchImpl = options?.fetchImpl ?? fetch;
  const chunkBytes = Math.max(1, Math.floor(options?.chunkBytes ?? KERNEL_INPUT_CHUNK_BYTES));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  for (let offset = 0; offset < bytes.byteLength; offset += chunkBytes) {
    const end = Math.min(offset + chunkBytes, bytes.byteLength);
    const chunk = bytes.subarray(offset, end);
    const response = await fetchImpl(new URL("/v1/chat/a1/kernel/input", config.baseUrl), {
      method: "POST",
      headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        conversationId,
        name,
        sha256,
        data: chunk.toString("base64"),
        offset,
        complete: end === bytes.byteLength,
      }),
    });
    if (!response.ok) throw new Error("a1_kernel_input_failed");
  }
}

/**
 * Q3 delivery requirement: append "must generate a file" only when this turn
 * has attachments or the user explicitly asks for a 图/表/文件. Deterministic
 * rules only — no model call. Greetings, follow-ups and "你确定吗" stay plain,
 * otherwise the kernel re-runs an analysis and re-plots on every turn.
 */
export const KERNEL_DELIVERY_REQUIREMENT =
  "【交付要求】需要图/表/文件时，必须在执行环境里真正生成文件并保存到当前工作目录（图片用 matplotlib 保存 PNG，≥150 dpi），不要只在文字中描述图形。" +
  "回答中只写结果文件名，不要写服务器内部路径或目录。";

/** "画个图"/"生成表格"/"给我 csv"/"要文件" etc. — a verb plus an artifact noun. */
const ARTIFACT_REQUEST_RE =
  /(?:画|绘制|绘|作图|做|生成|产出|输出|保存|导出|下载|整理|汇总|给我|提供|创建|写|出|来一?[张个份]?|加一?[张个份]?)[^。！？!?\n]{0,12}(?:图|图片|图表|图形|可视化|示意图|流程图|热图|火山图|柱状图|折线图|散点图|箱线图|plot|chart|figure|diagram|heatmap|png|svg|pdf|csv|tsv|xlsx|excel|表格|汇总表|附件|结果文件|文件|结果)/i;
/** Bare "图呢"/"要有图"/"需要文件" — explicit even without a leading verb. */
const BARE_ARTIFACT_DEMAND_RE = /(?:要有?|需要|必须|请给|给个|来个|加个)[^。！？!?\n]{0,4}(?:图|表|文件)|(?:图|表|文件)呢/;
/** "不要图"/"无需生成文件" is not a request. */
const NEGATED_ARTIFACT_RE = /(?:不要|不用|无需|不需要|别)[^。！？!?\n]{0,6}(?:图|表|文件)/;

export function shouldAppendDeliveryRequirement(query: string, attachmentCount = 0): boolean {
  if (attachmentCount > 0) return true;
  const text = (query || "").trim();
  if (!text) return false;
  if (NEGATED_ARTIFACT_RE.test(text)) return false;
  return ARTIFACT_REQUEST_RE.test(text) || BARE_ARTIFACT_DEMAND_RE.test(text);
}

/** One clause per skip reason, shared by the facts block and the user notice. */
function skippedInputClause(input: KernelSkippedInput, maxBytes: number): string {
  switch (input.reason) {
    case "too_large":
      return `文件过大，未载入执行环境（${formatBytes(input.size)}，本轮上限 ${formatBytes(maxBytes)}）`;
    case "upload_failed":
      return `传输失败，未载入执行环境（${formatBytes(input.size)}）`;
    case "verify_failed":
      return `文件校验失败，未载入执行环境（${formatBytes(input.size)}）`;
    case "invalid_name":
      return "文件名不允许，未载入执行环境";
    default:
      return "未载入执行环境";
  }
}

/**
 * Facts block for inputs that were selected but not loaded. Must contain the
 * exact sentence 文件过大，未载入执行环境; the same fact is appended to the
 * answer so the user is told, even when the model ignores the fact block.
 */
export function describeSkippedKernelInputs(skipped: KernelSkippedInput[], maxBytes = kernelInputMaxBytes()): string {
  if (!skipped.length) return "";
  return [
    "【未载入执行环境的输入文件】",
    ...skipped.map((input) => `- ${input.name}：${skippedInputClause(input, maxBytes)}。不要假设已读取该文件。`),
  ].join("\n");
}

/** User-visible notice appended to the answer for every skipped input. */
export function formatSkippedKernelInputNotice(skipped: KernelSkippedInput[], maxBytes = kernelInputMaxBytes()): string {
  if (!skipped.length) return "";
  return [
    "【输入文件提示】",
    ...skipped.map((input) => {
      const retry = input.reason === "upload_failed" ? "，可重试" : "";
      return `- ${input.name}：${skippedInputClause(input, maxBytes)}，本轮回答未使用该文件${retry}。`;
    }),
  ].join("\n");
}

/** Delimiter that actually occurs most in the first line (never a guess). */
export function detectDelimiter(line: string): "," | "\t" | ";" | "|" | null {
  const candidates: Array<["," | "\t" | ";" | "|", string]> = [
    [",", ","],
    ["\t", "\t"],
    [";", ";"],
    ["|", "|"],
  ];
  let best: { delimiter: "," | "\t" | ";" | "|"; count: number } | null = null;
  for (const [delimiter, token] of candidates) {
    const count = line.split(token).length - 1;
    if (count > 0 && (!best || count > best.count)) best = { delimiter, count };
  }
  return best ? best.delimiter : null;
}

const DELIMITER_LABEL: Record<string, string> = { ",": "逗号分隔", "\t": "制表符分隔", ";": "分号分隔", "|": "竖线分隔" };

/** Q4: the facts block shows the first lines verbatim so the model stops guessing values. */
export const KERNEL_FACTS_FIRST_LINES = 5;
export const KERNEL_FACTS_LINE_MAX_CHARS = 200;
export const KERNEL_FACTS_NO_VALUES_SENTENCE = "执行代码读取之前，不得描述文件中的数值";

/** Extensions whose bytes are readable text; anything else gets no facts block. */
const KERNEL_FACTS_TEXT_EXTENSIONS = /\.(csv|tsv|txt|json|md|smi)$/i;
const KERNEL_FACTS_IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i;

/** Truncate one source line for the facts block (code points counted, ellipsis added). */
export function truncateFactLine(line: string, maxChars = KERNEL_FACTS_LINE_MAX_CHARS): string {
  const characters = Array.from(line);
  if (characters.length <= maxChars) return line;
  return characters.slice(0, maxChars).join("") + "…";
}

/**
 * Deterministic facts about the files just staged into the kernel.
 *
 * The model used to run `pd.read_csv(path)`, see one column, and then guess the
 * separator in its answer ("制表符分隔") even when the file was comma-separated.
 * It also described cell values before running any code. The bytes are already
 * on our side, so measure the real delimiter/header here and hand the model the
 * first lines plus an explicit "do not describe values before executing code"
 * rule instead of letting it infer one.
 */
export async function describeKernelInputs(projectId: string, names: string[], sources?: KernelStagedInputs["sources"]): Promise<string> {
  if (!names.length) return "";
  const rows = await prisma.projectFile.findMany({
    where: { projectId, ...(sources ? { id: { in: sources.map(file => file.id) } } : { name: { in: names } }) },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, relPath: true, size: true },
  });
  // Q4 inlines the head of the file into the prompt, so it uses Biomni's 1 MiB
  // inline ceiling rather than the staging ceiling: a larger file is still
  // staged and readable by code, it just gets no verbatim head here.
  const maxBytes = KERNEL_INLINE_INPUT_MAX_BYTES;
  const seen = new Set<string>();
  const lines: string[] = [];
  const imageLines: string[] = [];
  for (const row of rows) {
    const key = sources ? row.id : row.name;
    if (seen.has(key)) continue;
    seen.add(key);
    const size = Number(row.size);
    if (KERNEL_FACTS_IMAGE_EXTENSIONS.test(row.name) && size > 0) {
      imageLines.push(
        `- ${row.name}：已挂载到本轮内核工作区的图片附件（${size} 字节）。请直接打开并视觉解读图中内容（坐标轴、聚类、颜色、图例、数值标注），不要只复述文件名。`,
      );
      continue;
    }
    if (!KERNEL_FACTS_TEXT_EXTENSIONS.test(row.name) || size <= 0 || size > maxBytes) continue;
    let text: string;
    try {
      text = (await readFile(blobPath(row.relPath.split("/")))).toString("utf8");
    } catch {
      continue;
    }
    const all = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
    if (!all.length) continue;
    const firstLines = all
      .slice(0, KERNEL_FACTS_FIRST_LINES)
      .map((line) => truncateFactLine(line));
    const delimiter = detectDelimiter(all[0]);
    const columns = delimiter
      ? all[0].split(delimiter).map((cell) => cell.replace(/^"|"$/g, "").trim()).filter(Boolean)
      : [];
    const header =
      delimiter && columns.length >= 2
        ? `- ${row.name}：平台存储副本为${DELIMITER_LABEL[delimiter]}，列名 ${columns.join("、")}，数据 ${Math.max(0, all.length - 1)} 行`
        : `- ${row.name}：未识别为表格（按原文给出前 ${firstLines.length} 行）`;
    lines.push(
      [
        header,
        `  前 ${firstLines.length} 行原文（每行最多 ${KERNEL_FACTS_LINE_MAX_CHARS} 字符）：`,
        ...firstLines.map((line) => `  ${line}`),
      ].join("\n"),
    );
  }
  const sections: string[] = [];
  if (sources?.length) {
    sections.push(["【本轮实际挂载的文件（原名 → data_lake 中的文件名）】",
      ...sources.map(file => JSON.stringify(file.name) + " → " + JSON.stringify(file.mountedAs)),
    ].join("\n"));
  }
  if (lines.length) {
    sections.push(
      [
        "【服务器实测的输入文件事实（列名与行数以此为准，不要猜测）】",
        ...lines,
        `${KERNEL_FACTS_NO_VALUES_SENTENCE}。`,
        "说明文件格式时：列名、行数按上述事实；不要断言用户原始文件的分隔符（平台上传时会规范化存储副本）；不要输出服务器内部路径或目录名。",
      ].join("\n"),
    );
  }
  if (imageLines.length) {
    sections.push(["【本轮挂载的图片附件（请视觉解析）】", ...imageLines].join("\n"));
  }
  return sections.join("\n\n");
}

function turnIdFor(conversationId: string): string {
  const base = conversationId.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^[^A-Za-z0-9]+/, "").slice(0, 100) || "chat";
  return base + "-" + randomUUID().replace(/-/g, "").slice(0, 12);
}

function abortError(timedOut: boolean): Error {
  if (timedOut) {
    return new KernelA1Error("a1_kernel_timeout", "The upstream kernel turn timed out.", true, true);
  }
  return new DOMException("The upstream kernel turn was aborted.", "AbortError");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Runtime guard: never forward a malformed server frame into the UI. */
function asA1Event(value: unknown): A1Event | undefined {
  if (!isRecord(value)) return undefined;
  const type = value.type;
  const round = value.round;
  if (typeof round !== "number" || !Number.isInteger(round) || round < 0) return undefined;
  if (type === "thinking" || type === "observation" || type === "solution" || type === "parse_error") {
    return typeof value.text === "string" ? ({ type, round, text: value.text } as A1Event) : undefined;
  }
  if (type === "execute") {
    return typeof value.code === "string" ? { type, round, code: value.code } : undefined;
  }
  return undefined;
}

type SseFrame = { event: string; data: unknown };

/** Parse SSE without depending on the browser stream client module. */
async function* parseSse(response: Response): AsyncGenerator<SseFrame> {
  const body = response.body;
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let separator = buffer.indexOf("\n\n");
      while (separator !== -1) {
        const frame = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        const parsed = parseFrame(frame);
        if (parsed) yield parsed;
        separator = buffer.indexOf("\n\n");
      }
    }
    buffer += decoder.decode();
    const trailing = parseFrame(buffer);
    if (trailing) yield trailing;
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* The stream is already closed. */
    }
    reader.releaseLock();
  }
}

function parseFrame(frame: string): SseFrame | undefined {
  let event = "message";
  const dataLines: string[] = [];
  for (const line of frame.split(/\r?\n/)) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  if (dataLines.length === 0) return undefined;
  try {
    return { event, data: JSON.parse(dataLines.join("\n")) };
  } catch {
    return undefined;
  }
}

async function deleteTurn(
  config: KernelA1TransportConfig,
  turnId: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  try {
    await fetchImpl(config.baseUrl + "/v1/chat/a1/kernel/turn/" + encodeURIComponent(turnId), {
      method: "DELETE",
      headers: { Authorization: "Bearer " + config.token },
      signal: AbortSignal.timeout(1_000),
    });
  } catch {
    /* Cancellation is best-effort; the server deadline is the backstop. */
  }
}

/**
 * Run one turn against the kernel SSE route. The caller owns the feature flag
 * and must only call this when kernelA1Enabled() is true.
 */
export async function runKernelA1Turn(input: KernelA1TurnInput): Promise<KernelA1TurnResult> {
  const config = input.config ?? kernelA1Config(input.env);
  if (!config) {
    throw new KernelA1Error(
      "a1_kernel_configuration_unavailable",
      "The upstream A1 kernel URL/token is not configured.",
      false,
    );
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const turnId = input.turnId ?? turnIdFor(input.conversationId);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(turnId)) {
    throw new KernelA1Error("a1_kernel_turn_id_invalid", "The kernel turn id is invalid.", false);
  }
  const timeoutMs = Math.max(1, Math.floor(input.timeoutMs ?? config.timeoutMs));
  const timeoutSeconds = Math.max(1, Math.min(3600, Math.ceil(timeoutMs / 1_000)));

  const controller = new AbortController();
  let timedOut = false;
  let terminal = false;
  const onExternalAbort = () => controller.abort(input.signal?.reason);
  if (input.signal?.aborted) {
    controller.abort(input.signal.reason);
  } else {
    input.signal?.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("a1_kernel_timeout"));
  }, timeoutMs);

  try {
    const response = await fetchImpl(config.baseUrl + "/v1/chat/a1/kernel/turn", {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + config.token,
      },
      body: JSON.stringify({
        conversationId: input.conversationId,
        query: input.query,
        history: input.history,
        turnId,
        timeoutSeconds,
        inputFiles: input.inputFiles ?? [],
        // 只在真有内容时出现：空串/空数组会把请求体撑成一个谁也没用的形状，
        // 也让内核那侧的「没设置」与「设置成空」分不开。
        ...(input.projectContext?.trim() ? { projectContext: input.projectContext } : {}),
        ...(input.projectSkills?.length ? { projectSkills: input.projectSkills } : {}),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      terminal = true;
      let code = "a1_kernel_http_error";
      let message = "The upstream kernel route returned " + response.status + ".";
      let retryable = response.status >= 500;
      try {
        const payload = (await response.json()) as unknown;
        if (isRecord(payload)) {
          if (typeof payload.code === "string" && /^[a-z0-9_]{1,80}$/.test(payload.code)) code = payload.code;
          if (typeof payload.message === "string") message = payload.message;
          if (typeof payload.retryable === "boolean") retryable = payload.retryable;
        }
      } catch {
        /* Keep the status-derived fallback. */
      }
      if (code === A1_KERNEL_PROVIDER_INSUFFICIENT_BALANCE) {
        throw new KernelA1Error(code, PROVIDER_BALANCE_MESSAGE, false);
      }
      throw new KernelA1Error(code, message, retryable);
    }

    const events: A1Event[] = [];
    let reply = "";
    let rounds = 0;
    let done = false;

    for await (const frame of parseSse(response)) {
      if (controller.signal.aborted) break;
      if (frame.event === "a1") {
        const event = asA1Event(frame.data);
        if (event) {
          events.push(event);
          rounds = Math.max(rounds, event.round + 1);
          input.onEvent?.(event);
        }
        continue;
      }
      if (frame.event === "reply") {
        if (isRecord(frame.data) && typeof frame.data.reply === "string") reply = frame.data.reply;
        continue;
      }
      if (frame.event === "done") {
        if (isRecord(frame.data)) {
          if (typeof frame.data.reply === "string") reply = frame.data.reply;
          if (typeof frame.data.rounds === "number" && Number.isInteger(frame.data.rounds)) rounds = frame.data.rounds;
        }
        done = true;
        terminal = true;
        break;
      }
      if (frame.event === "error") {
        terminal = true;
        const payload = isRecord(frame.data) ? frame.data : {};
        const code = typeof payload.code === "string" && payload.code ? payload.code : "a1_kernel_turn_failed";
        const message = typeof payload.message === "string" ? payload.message : "The upstream kernel turn failed.";
        const retryable = payload.retryable === true;
        if (code === A1_KERNEL_PROVIDER_INSUFFICIENT_BALANCE) {
          throw new KernelA1Error(code, PROVIDER_BALANCE_MESSAGE, false);
        }
        throw new KernelA1Error(code, message, retryable, code === "turn_cancelled");
      }
    }

    if (controller.signal.aborted) throw abortError(timedOut);
    if (!done) {
      throw new KernelA1Error(
        "a1_kernel_stream_incomplete",
        "The upstream kernel stream ended before the done event.",
        true,
      );
    }
    return { reply, events, rounds, turnId };
  } catch (error) {
    if (error instanceof KernelA1Error) throw error;
    if (controller.signal.aborted) throw abortError(timedOut);
    const message = error instanceof Error && error.message ? error.message : "The upstream kernel request failed.";
    throw new KernelA1Error("a1_kernel_transport_failed", message, true);
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onExternalAbort);
    if (!terminal) await deleteTurn(config, turnId, fetchImpl);
  }
}
