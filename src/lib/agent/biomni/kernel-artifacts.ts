import { extname } from "node:path";

import { prisma } from "@/lib/db";
import { isHiddenRunArtifact } from "@/lib/files/hidden-artifacts";
import { publishedRelPath, registerPublishedFile } from "@/lib/files-publish";
import { kernelA1Config } from "./a1-kernel-transport";
import { PLOT_EXTENSIONS, selectArtifactsForTurn } from "./artifact-quota";

/**
 * Collect the upstream A1 kernel's per-turn output files.
 *
 * The kernel's execution sandbox writes results (matplotlib PNGs, tables, logs)
 * into its own work dir; nothing used to come back, so a finished turn showed
 * text only: zero images in chat, nothing in the results dock, and no file the
 * researcher could download. This module snapshots that work dir before a turn,
 * diffs it afterwards, downloads the new/changed files through the kernel's
 * bearer-authenticated `/v1/chat/a1/kernel/file` route and registers each one as
 * a project file (blob + `ProjectFile` row) so `/api/files` and the results dock
 * serve them like any other upload.
 *
 * Paths are stored as `<userId>/<projectId>/out/<conversationId>/<name>`: the
 * conversation segment is what scopes the results dock to the current task.
 *
 * 「选哪些文件」不在这里决定：配额规则在 `artifact-quota.ts`（纯函数、可穷举
 * 测试），本模块只负责「扫盘 → 交配额 → 下载 → 落库 → 回传未登记」。
 */

/** Files bigger than this are left in the sandbox instead of copied into a blob. */
const MAX_ARTIFACT_BYTES = 25 * 1024 * 1024;
/**
 * 单轮下载总字节预算。
 *
 * 条数配额（`artifact-quota.ts`）挡住的是「数量」，挡不住体积：28 个上限内的
 * 文件也可能各自接近 25MB，一轮就把 blob 写入与带宽打满。96MB 的依据是实测
 * 单轮产物总量多在 10MB 量级、极端 run（大矩阵 + 4 份图）也不到 80MB；
 * 超预算的条目**不下载**，直接记 `exists-not-registered`（盘上有、本轮没搬
 * 回来），绝不写进「未生成」。
 */
const MAX_ARTIFACT_TOTAL_BYTES = 96 * 1024 * 1024;
const ARTIFACT_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".svg", ".webp", ".gif", ".pdf",
  ".csv", ".tsv", ".json", ".md", ".txt", ".html", ".xlsx", ".zip",
  // `.rds`：R 生态的交付格式（Seurat / DESeq2 的结果对象）。Biomni 的 R 分支
  // 默认落盘就是它；缺一条白名单不是「用户不需要」，是「平台看不见」——
  // 结果是正文里点名了、文件也在磁盘上，用户却一个都下载不到。
  ".rds",
]);
/**
 * `.h5ad` / `.parquet` 有意**不加**：单细胞对象与大矩阵几乎必然超过 25MB
 * （本模块的单文件上限），加进白名单后它们能得到的唯一结果是「被体积判定
 * 丢弃、再多一条未登记记录」。真要带走这类大对象属于大文件通道的问题
 * （直传对象存储 / 分片），不该靠扩一条扩展名假装解决。
 *
 * 图类扩展名从 `artifact-quota` 取同一份 `PLOT_EXTENSIONS`：收集侧与展示侧
 * 对「这条算图还是算表」必须只有一个答案。
 */
const IMAGE_EXTENSIONS = PLOT_EXTENSIONS;

export type KernelArtifactSnapshot = Map<string, { size: number; mtimeMs: number }>;

export type KernelArtifact = {
  fileId: string;
  name: string;
  relPath: string;
  mime: string;
  size: number;
  kind: "plot" | "output";
};

/**
 * 本轮「盘上有、但没进结果区」的文件。
 *
 * 存在的唯一理由是修一个事实错误：`formatKernelResultSection` 曾把「模型点名、
 * 但本轮没登记」的文件标成「（未生成）」。可配额截断、25MB 超限、白名单外、
 * 下载失败的文件**确实已经生成**，只是平台没搬回来 —— 说成「未生成」会让用户
 * 直接放弃一个已经算出来的结果，重跑一遍同样的分析。
 */
/**
 * 「盘上有、本轮没登记」的原因词表（**冻结**，日志与排障按它分支）。
 *
 * - `exists-not-registered`：盘上有，但本轮没登记（配额截断 / 总量预算 / 未改写且查不到登记行）。
 * - `too-large`：单文件超过 25MB。
 * - `unsupported`：扩展名不在结果白名单里。
 * - `download-failed`：选中了但取字节失败（内核 5xx / 超时 / 空响应）。
 * - `register-failed`：字节到手但落库失败（blob 写入 / 行写入异常）。
 * - `registered-earlier`：更早的某一轮已登记过（本轮未改写）。只用来抑制「未生成」，
 *   **不产生任何用户可见行**。
 */
export type KernelUnregisteredReason =
  | "exists-not-registered"
  | "too-large"
  | "unsupported"
  | "download-failed"
  | "register-failed"
  | "registered-earlier";

export type KernelUnregisteredArtifact = {
  name: string;
  reason: KernelUnregisteredReason;
};

export type KernelTurnCollection = {
  /** 本轮实际下载并登记为 `ProjectFile` 的文件（顺序 = 下载顺序）。 */
  artifacts: KernelArtifact[];
  /** 盘上存在、但本轮没进 `artifacts` 的文件。 */
  unregistered: KernelUnregisteredArtifact[];
};

type KernelFileEntry = { path: string; size: number; mtimeMs: number };

function kernelUrl(path: string): URL | null {
  const config = kernelA1Config();
  if (!config) return null;
  return new URL(path, config.baseUrl);
}

function headers(): Record<string, string> | null {
  const config = kernelA1Config();
  if (!config) return null;
  return { authorization: `Bearer ${config.token}` };
}

/** One request against the kernel route; never throws (artifact capture is best effort). */
async function kernelFetch(path: string, init?: RequestInit): Promise<Response | null> {
  const url = kernelUrl(path);
  const auth = headers();
  if (!url || !auth) return null;
  try {
    return await fetch(url, {
      ...init,
      headers: { ...auth, ...(init?.headers || {}) },
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
  } catch {
    return null;
  }
}

export function kernelArtifactsEnabled(): boolean {
  return kernelA1Config() !== undefined;
}

/** Work-dir inventory `{path: {size, mtimeMs}}`; null when the kernel is unreachable. */
export async function snapshotKernelWorkdir(conversationId: string): Promise<KernelArtifactSnapshot | null> {
  const query = `?conversationId=${encodeURIComponent(conversationId)}`;
  const response = await kernelFetch("/v1/chat/a1/kernel/files" + query);
  if (!response || !response.ok) return null;
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return null;
  }
  const files = (payload as { files?: unknown }).files;
  if (!Array.isArray(files)) return null;
  const snapshot: KernelArtifactSnapshot = new Map();
  for (const entry of files) {
    if (!entry || typeof entry !== "object") continue;
    const path = (entry as { path?: unknown }).path;
    const size = (entry as { size?: unknown }).size;
    const mtimeMs = (entry as { mtimeMs?: unknown }).mtimeMs;
    if (typeof path !== "string" || typeof size !== "number") continue;
    snapshot.set(path, {
      size,
      mtimeMs: typeof mtimeMs === "number" ? mtimeMs : 0,
    });
  }
  return snapshot;
}

async function downloadKernelFile(path: string, conversationId: string): Promise<Buffer | null> {
  const query = `?path=${encodeURIComponent(path)}&conversationId=${encodeURIComponent(conversationId)}`;
  const response = await kernelFetch(`/v1/chat/a1/kernel/file${query}`);
  if (!response || !response.ok) return null;
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_ARTIFACT_BYTES) return null;
  try {
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.byteLength > 0 && bytes.byteLength <= MAX_ARTIFACT_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * A5-b: a conversation only collects its own subtree. Paths from the legacy
 * shared layout (no `conversations/` prefix) are still accepted so an in-flight
 * upgrade does not lose already-produced results.
 */
function conversationScoped(path: string, conversationId: string): boolean {
  if (!path.startsWith("conversations/")) return true;
  return path.startsWith(`conversations/${conversationId}/`);
}

function mimeFor(name: string): string {
  const ext = extname(name).toLowerCase();
  switch (ext) {
    case ".png": return "image/png";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    case ".svg": return "image/svg+xml";
    case ".webp": return "image/webp";
    case ".gif": return "image/gif";
    case ".pdf": return "application/pdf";
    case ".csv": return "text/csv";
    case ".tsv": return "text/tab-separated-values";
    case ".json": return "application/json";
    case ".md": return "text/plain";
    case ".txt": return "text/plain";
    case ".html": return "text/html";
    case ".xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case ".zip": return "application/zip";
    // R 的结果对象没有注册的 mime type：octet-stream 是唯一诚实的答案，
    // 写成伪 text/plain 会让浏览器把二进制当文本预览成一屏乱码。
    case ".rds": return "application/octet-stream";
    default: return "application/octet-stream";
  }
}

function artifactName(path: string): string {
  const base = path.split("/").filter(Boolean).pop() || "result";
  const safe = base.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[.]+/, "").slice(0, 120);
  return safe || "result";
}

/**
 * Sandbox scratch: hidden temp files and pip/ipython caches are not results.
 *
 * 抽成函数是为了让「候选集」与「磁盘基线」用**同一条**规则：两条口径各自写
 * 一遍，基线就会把 `.ipynb_checkpoints/` 里的副本当成「已生成」，于是真正
 * 没生成的文件反而被静默放过。
 */
function isSandboxScratch(path: string): boolean {
  return path.split("/").some((segment) => segment.startsWith(".") || segment === "__pycache__");
}

/** 本轮新增或改写（同名图重画也算）：`before` 里没有，或体积/时间变了。 */
function touchedThisTurn(
  path: string,
  meta: { size: number; mtimeMs: number },
  before: KernelArtifactSnapshot | null,
): boolean {
  if (!before) return false;
  const prior = before.get(path);
  if (!prior) return true;
  // Touched (rewritten) during the turn, e.g. the same plot name regenerated.
  return prior.size !== meta.size || meta.mtimeMs > prior.mtimeMs;
}

/**
 * Register one downloaded result. `registerPublishedFile` owns the idempotency
 * contract (same relPath → same row; changed bytes → in-place update; missing
 * blob → repaired), so the kernel channel and the worker channel cannot drift.
 */
async function registerArtifact(input: {
  userId: string;
  projectId: string;
  conversationId: string;
  name: string;
  bytes: Buffer;
}): Promise<KernelArtifact> {
  const mime = mimeFor(input.name);
  const relPath = publishedRelPath({
    userId: input.userId,
    projectId: input.projectId,
    conversationId: input.conversationId,
    name: input.name,
  });
  const published = await registerPublishedFile({
    userId: input.userId,
    projectId: input.projectId,
    relPath,
    name: input.name,
    mime,
    bytes: input.bytes,
    sourceRef: `kernel-turn:${input.conversationId}`,
    uploadMethod: "kernel",
  });
  return {
    fileId: published.fileId,
    name: published.name,
    relPath: published.relPath,
    mime: published.mime,
    size: published.size,
    kind: published.kind,
  };
}

/**
 * B4b: notebooks that live only in the kernel work dir.
 *
 * `.ipynb` is intentionally absent from `ARTIFACT_EXTENSIONS` (the results dock
 * filters `execution_trace*.ipynb` anyway), so a turn's notebook is never
 * registered as a `ProjectFile`. The trace download route falls back to the
 * work-dir inventory and pulls the bytes through the same authenticated kernel
 * file route. Not configured / unreachable / nothing matching all return [] —
 * the caller answers 404, never 500.
 */
export async function collectKernelTraceNotebooks(
  conversationId: string,
): Promise<Array<{ name: string; bytes: Buffer }>> {
  if (!conversationId || !kernelArtifactsEnabled()) return [];
  const snapshot = await snapshotKernelWorkdir(conversationId);
  if (!snapshot) return [];
  const notebooks: Array<{ name: string; bytes: Buffer }> = [];
  for (const [path, meta] of snapshot) {
    const base = path.split("/").filter(Boolean).pop() || "";
    if (!isHiddenRunArtifact(base)) continue;
    if (meta.size <= 0 || meta.size > MAX_ARTIFACT_BYTES) continue;
    const bytes = await downloadKernelFile(path, conversationId);
    if (!bytes) continue;
    notebooks.push({ name: artifactName(base), bytes });
  }
  return notebooks;
}

/**
 * Diff the kernel work dir against `before`, download this turn's results and
 * register them as project files. An empty collection comes back when the
 * kernel is not configured, is unreachable, or produced nothing new — a turn
 * must never fail because artifact capture did.
 *
 * `inputNames` are the staged inputs for this turn (they were written before the
 * snapshot and are not results of it). `priorityNames` are the filenames the
 * model named in its own reply: they win a reserved slot inside the quota,
 * because they are the ones the user is about to look for.
 *
 * 返回值里除了 `artifacts`，还有 `unregistered`（盘上有、本轮没进结果区）。
 * 后者是「不再谎报」的依据：配额截断、25MB 超限、扩展名白名单外、下载或落库
 * 失败的文件**都已经生成**，只是平台没搬回来，正文绝不能把它们标成「未生成」。
 */
export async function collectKernelTurnArtifactsDetailed(input: {
  userId: string;
  projectId: string;
  conversationId: string;
  before: KernelArtifactSnapshot | null;
  inputNames?: string[];
  /** 模型在回复里点名的文件名（去重、保持出现顺序），用于配额保留位。 */
  priorityNames?: string[];
}): Promise<KernelTurnCollection> {
  const empty: KernelTurnCollection = { artifacts: [], unregistered: [] };
  if (!input.before || !kernelArtifactsEnabled()) return empty;
  const after = await snapshotKernelWorkdir(input.conversationId);
  if (!after) return empty;

  const skip = new Set((input.inputNames || []).filter(Boolean));
  /** 可收候选：白名单扩展名 + 体积在限内 + 本轮新增/改写。 */
  const eligible: KernelFileEntry[] = [];
  /** 盘上有、但不可收：标好原因（超 25MB / 白名单外 / 本轮未改写）。 */
  const present: Array<KernelFileEntry & { reason: KernelUnregisteredReason }> = [];
  /** 白名单内、体积合规、但本轮没改写："早前轮已登记"还是"真的没登记"要查库才知道。 */
  const stale: KernelFileEntry[] = [];
  for (const [path, meta] of after) {
    // 会话隔离：别的会话子树不算这一轮。
    if (!conversationScoped(path, input.conversationId)) continue;
    // 沙箱垃圾（隐藏文件 / `__pycache__`）连「未登记」都不进，否则正文会被噪声污染。
    if (isSandboxScratch(path)) continue;
    const base = path.split("/").filter(Boolean).pop() || "";
    // 本轮暂存输入不是结果。
    if (!base || skip.has(base) || skip.has(path)) continue;
    // 空文件与无扩展名文件按沙箱垃圾处理（临时句柄、锁文件）。
    if (meta.size <= 0 || !extname(base)) continue;
    const entry = { path, size: meta.size, mtimeMs: meta.mtimeMs };
    if (meta.size > MAX_ARTIFACT_BYTES) {
      present.push({ ...entry, reason: "too-large" });
      continue;
    }
    if (!ARTIFACT_EXTENSIONS.has(extname(base).toLowerCase())) {
      present.push({ ...entry, reason: "unsupported" });
      continue;
    }
    if (touchedThisTurn(path, meta, input.before)) eligible.push(entry);
    else stale.push(entry);
  }

  const selection = selectArtifactsForTurn({ candidates: eligible, priorityNames: input.priorityNames });

  const artifacts: KernelArtifact[] = [];
  /** 选中了、但没搬回来的文件（超预算 / 下载失败 / 落库失败）。 */
  const failed: KernelUnregisteredArtifact[] = [];
  let bytesUsed = 0;
  for (const entry of selection.selected) {
    const name = artifactName(entry.path);
    // 累积字节预算：条数配额挡不住体积，几十个接近上限的文件能打满 blob 与带宽。
    if (bytesUsed + entry.size > MAX_ARTIFACT_TOTAL_BYTES) {
      failed.push({ name, reason: "exists-not-registered" });
      continue;
    }
    const bytes = await downloadKernelFile(entry.path, input.conversationId);
    if (!bytes) {
      failed.push({ name, reason: "download-failed" });
      continue;
    }
    bytesUsed += bytes.byteLength;
    try {
      artifacts.push(await registerArtifact({
        userId: input.userId,
        projectId: input.projectId,
        conversationId: input.conversationId,
        name,
        bytes,
      }));
    } catch {
      /* A single unwritable result must not lose the rest of the turn's files. */
      failed.push({ name, reason: "register-failed" });
    }
  }

  /**
   * 未登记清单（按名字去重）。规则：先写入的原因生效，只有 `registered-earlier`
   * 这条最弱的原因允许被后写的具体原因覆盖（同名文件可能既是配额被截、又在
   * stale 名单里）。除 `registered-earlier` 外，正文都要点名说明「已生成」。
   */
  const unregistered = new Map<string, KernelUnregisteredReason>();
  const remember = (name: string, reason: KernelUnregisteredReason): void => {
    const current = unregistered.get(name);
    // registered-earlier 是最弱的一条：任何具体原因都能覆盖它。
    if (current && current !== "registered-earlier") return;
    unregistered.set(name, reason);
  };
  for (const entry of selection.skipped) remember(artifactName(entry.path), "exists-not-registered");
  for (const entry of failed) remember(entry.name, entry.reason);
  for (const entry of present) remember(artifactName(entry.path), entry.reason);
  if (stale.length) {
    /**
     * 「本轮未改写」的盘上文件多半是更早轮的结果。一次 `findMany` 就能分辨，
     * 成本可接受；查不到（或这次查询失败）就保守按 `exists-not-registered` 记 ——
     * 宁可多标一次「已生成」，也不要把存在的文件说成不存在。
     */
    let registeredEarlier = new Set<string>();
    try {
      const rows = await prisma.projectFile.findMany({
        where: {
          projectId: input.projectId,
          relPath: {
            in: stale.map((entry) => publishedRelPath({
              userId: input.userId,
              projectId: input.projectId,
              conversationId: input.conversationId,
              name: artifactName(entry.path),
            })),
          },
        },
        select: { relPath: true },
      });
      registeredEarlier = new Set(rows.map((row) => row.relPath));
    } catch {
      registeredEarlier = new Set();
    }
    for (const entry of stale) {
      const name = artifactName(entry.path);
      const relPath = publishedRelPath({
        userId: input.userId,
        projectId: input.projectId,
        conversationId: input.conversationId,
        name,
      });
      remember(name, registeredEarlier.has(relPath) ? "registered-earlier" : "exists-not-registered");
    }
  }

  return {
    artifacts,
    unregistered: [...unregistered].map(([name, reason]) => ({ name, reason })),
  };
}

/**
 * 兼容壳：签名与返回值形状**不变**（`tests/result-dock-files.test.ts` 断言 `.length`）。
 * 新代码请直接用 `collectKernelTurnArtifactsDetailed`，它才回传「盘上有、本轮没进
 * 结果区」的清单。
 */
export async function collectKernelTurnArtifacts(input: {
  userId: string;
  projectId: string;
  conversationId: string;
  before: KernelArtifactSnapshot | null;
  inputNames?: string[];
  priorityNames?: string[];
}): Promise<KernelArtifact[]> {
  const collection = await collectKernelTurnArtifactsDetailed(input);
  return collection.artifacts;
}

/** `/api/files/{userId}/{projectId}/...` download URL for one artifact. */
export function artifactHref(relPath: string): string {
  const encoded = relPath.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return `/api/files/${encoded}`;
}

/** Header of the platform-authored result-file list appended to the answer. */
export const KERNEL_RESULT_SECTION_HEADER = "【本轮结果文件（平台实际收集）】";

/**
 * 「已生成、本轮未纳入结果区」的行数上限。
 *
 * 只对模型点名的条目出行：30 行清单会砸到用户脸上，超出部分留在
 * `unregistered` 里进日志/排障，不进正文。
 */
const MAX_UNREGISTERED_LINES = 12;

/** 「已生成但没搬回来」的行内说明。与「（未生成）」是两件完全不同的事实。 */
export const KERNEL_GENERATED_NOT_LISTED_SUFFIX = "（已生成，本轮未纳入结果区）";

/** 超出行数上限时的汇总行：`另有 N 个已生成文件未纳入结果区`。 */
export const KERNEL_MORE_GENERATED_PREFIX = "另有 ";
export const KERNEL_MORE_GENERATED_SUFFIX = " 个已生成文件未纳入结果区（见任务结果区明细）";

/**
 * A filename-looking mention inside the model answer, with a result extension.
 *
 * 扩展名清单必须与 `ARTIFACT_EXTENSIONS` 同源：白名单里加了 `.rds` 却不加到
 * 这里，正文提到 `dds_object.rds` 就既不会被识别为「点名文件」（配额不给保留
 * 位），也进不了「未生成」核对 —— 白名单等于白加。
 */
const MENTIONED_FILE_RE =
  /(?<![\p{L}\p{N}])([\p{L}\p{N}][\p{L}\p{N}._-]{0,120}\.(?:png|jpe?g|svg|webp|gif|pdf|csv|tsv|json|md|txt|html|xlsx|zip|rds))(?![\/\p{L}\p{N}])/giu;

/** Filenames mentioned in the answer text, first occurrence order, de-duplicated. */
export function mentionedFileNames(reply: string): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const match of reply.matchAll(MENTIONED_FILE_RE)) {
    const name = match[1];
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

/**
 * Q6: the answer's result-file list comes from the platform's actual collection
 * output, not from model prose. The判定基准 is「已登记 ∪ 已存在」：
 *
 * | 模型提到的名字 | 判定 | 输出行 |
 * |---|---|---|
 * | ∈ `artifacts` | 已登记 | `- name` |
 * | ∈ `unregisteredNames` | 已生成·未登记 | `- name（已生成，本轮未纳入结果区）` |
 * | ∈ `existingNames` | 已存在（早前轮登记过） | 不输出（既不列也不标未生成） |
 * | ∈ `inputNames` / `knownInputNames` | 输入 | 不输出 |
 * | 其余 | 未生成 | `- name（未生成）` |
 *
 * 为什么要有第二类：配额截断、25MB 超限、白名单外的文件**确实已经生成**，只是
 * 平台没搬回来。把它标成「未生成」是事实错误 —— 用户会重跑一遍同样的分析去追
 * 一个其实早就算出来的表格。
 *
 * `unregisteredNames` 只对「模型点名」的条目出行，且上限 12 条：30 行清单会砸
 * 到用户脸上。超出的部分压成一行 `另有 N 个已生成文件未纳入结果区`，明细留给
 * 结果区与日志 —— 不逐条列，但也不让它们凭空消失。
 *
 * Returns "" when there is nothing to report (no artifacts, no generated-but-unlisted
 * name, no invented name); otherwise the section, ready to append to the answer.
 */
export function formatKernelResultSection(input: {
  reply: string;
  artifacts: Array<Pick<KernelArtifact, "name">>;
  /** Files staged into the kernel for this turn (they are inputs, not results). */
  inputNames?: string[];
  /** Known project inputs (all kinds except output/plot) — never labelled 未生成. */
  knownInputNames?: string[];
  /** 盘上确实存在、但本轮没进结果区的文件（`collectKernelTurnArtifactsDetailed` 提供）。 */
  unregisteredNames?: string[];
  /** 盘上确实存在的其他文件（含更早轮已登记的），只用于抑制「未生成」。 */
  existingNames?: string[];
}): string {
  const lower = (names?: string[]) => new Set((names ?? []).filter(Boolean).map((name) => name.toLowerCase()));
  const actual = new Set(input.artifacts.map((artifact) => artifact.name.toLowerCase()));
  const unregistered = lower(input.unregisteredNames);
  const existing = new Set([...lower(input.existingNames), ...lower(input.inputNames), ...lower(input.knownInputNames)]);

  const mentioned = mentionedFileNames(input.reply);
  // 已生成但本轮没纳入结果区：点名才说，且最多 12 行。
  const allGeneratedNotListed = mentioned.filter((name) => {
    const key = name.toLowerCase();
    return !actual.has(key) && unregistered.has(key);
  });
  const generatedNotListed = allGeneratedNotListed.slice(0, MAX_UNREGISTERED_LINES);
  // 超出上限的部分不再逐条列（30 行清单会砸到用户脸上），但也不能让它们凭空消失 ——
  // 用一行「另有 N 个」交代总数，明细留给结果区与日志。
  const overflowGenerated = allGeneratedNotListed.length - generatedNotListed.length;
  // 确实没有：不在这四张名单里的提及。
  const missing = mentioned.filter((name) => {
    const key = name.toLowerCase();
    return !actual.has(key) && !unregistered.has(key) && !existing.has(key);
  });

  if (!input.artifacts.length && !generatedNotListed.length && !missing.length) return "";
  const lines = [KERNEL_RESULT_SECTION_HEADER];
  for (const artifact of input.artifacts) lines.push(`- ${artifact.name}`);
  for (const name of generatedNotListed) lines.push(`- ${name}${KERNEL_GENERATED_NOT_LISTED_SUFFIX}`);
  if (overflowGenerated > 0) lines.push(`${KERNEL_MORE_GENERATED_PREFIX}${overflowGenerated}${KERNEL_MORE_GENERATED_SUFFIX}`);
  for (const name of missing) lines.push(`- ${name}（未生成）`);
  return lines.join("\n");
}

/** Append a platform section to the answer without trailing blank lines. */
export function appendKernelResultSection(reply: string, section: string): string {
  if (!section) return reply;
  const trimmed = reply.trimEnd();
  return trimmed ? `${trimmed}\n\n${section}` : section;
}

export function isImageArtifact(artifact: { mime: string; name: string }): boolean {
  return artifact.mime.startsWith("image/") || IMAGE_EXTENSIONS.has(extname(artifact.name).toLowerCase());
}
