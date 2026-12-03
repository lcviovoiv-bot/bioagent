/**
 * 云存储导入的**纯契约层**：错误类型、请求体解析、任务状态机。
 *
 * 为什么与 `imports.ts` 分开：这一层不碰 Prisma、不碰网络、不碰 `next/server`，
 * 因此它是唯一能在任何环境里被单测覆盖的部分。凡是「字段名 / 数量上限 /
 * 轮询快照形状」的规则都必须落在这里 —— 这些才是和上游对齐的契约，
 * 而下载实现（`runImportJob`）是本地决定。
 *
 * 状态存放：进程内 Map + TTL。`prisma/migrations-draft/A06.prisma.snippet`
 * 给了持久化表；本轮不改 `schema.prisma`（多 agent 并行），所以任务状态在
 * 进程重启后丢失 —— 这与「导入任务本质是短生命周期」相符，但**不是**可以
 * 长期依赖的存储。INT 合表后把 `jobs` 换成 Prisma 实现即可。
 */
import { newId } from "@/lib/ids";

import {
  classifyCloudLink,
  MAX_IMPORT_FILES,
  MAX_IMPORT_FILE_BYTES,
  MAX_LINK_IMPORTS,
  toImportView,
  type CloudImportFileView,
  type CloudImportJobView,
  type CloudProviderId,
} from "./types";

export class CloudImportError extends Error {
  constructor(
    public code: string,
    public status: 400 | 403 | 404 | 409 | 413,
  ) {
    super(code);
    this.name = "CloudImportError";
  }
}

export type ImportFile = {
  ref: string;
  name: string;
  size: number;
  folderName: string;
  status: CloudImportFileView["status"];
  percent: number;
  fileId: string;
  s3Path: string;
  error?: string;
};

export type ImportJob = {
  id: string;
  userId: string;
  provider: CloudProviderId;
  projectId: string;
  targetSegments: string[];
  createdAt: number;
  updatedAt: number;
  cancelled: boolean;
  files: ImportFile[];
};

/** 任务保留 6 小时：够用户关掉页面再回来，也不至于把内存当日志用。 */
const JOB_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_PATH_DEPTH = 8;
const MAX_SEGMENT = 64;

const jobs = new Map<string, ImportJob>();

/**
 * 推进器钩子。`createImportJob` 建完任务要立刻推进（连了 provider 就真下载，
 * 没连就毫秒级标失败），而下载实现依赖 Prisma 与网络，不能放在这一层。
 * 由 `imports.ts` 在模块加载时注入，未注入时任务停在 `pending` ——
 * 这正是单测需要的行为（不产生任何 I/O）。
 */
let runner: (job: ImportJob) => Promise<void> = async () => undefined;

export function setImportRunner(fn: (job: ImportJob) => Promise<void>): void {
  runner = fn;
}

export function importJobCount(): number {
  return jobs.size;
}

function sweep(now = Date.now()) {
  for (const [id, job] of jobs) {
    if (now - job.updatedAt > JOB_TTL_MS) jobs.delete(id);
  }
}

/** `target_path` 是项目内的相对目录；空 = 项目根。拒绝绝对路径与 `..`。 */
export function parseTargetPath(raw: unknown): string[] {
  if (raw === undefined || raw === null || raw === "") return [];
  if (typeof raw !== "string") throw new CloudImportError("invalid_target_path", 400);
  const trimmed = raw.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!trimmed) return [];
  const parts = trimmed.split("/");
  if (parts.length > MAX_PATH_DEPTH) throw new CloudImportError("invalid_target_path", 400);
  for (const part of parts) {
    if (!part || part === "." || part === ".." || part.length > MAX_SEGMENT) {
      throw new CloudImportError("invalid_target_path", 400);
    }
    // 盘符形态（`C:`）在 Windows 上是「另一个卷」，绝不能当目录名落进 blob 树。
    if (/^[A-Za-z]:$/.test(part)) throw new CloudImportError("invalid_target_path", 400);
    if (/[\u0000-\u001f\u007f]/.test(part)) throw new CloudImportError("invalid_target_path", 400);
  }
  return parts;
}

function safeName(raw: unknown, fallback: string): string {
  const text = typeof raw === "string" ? raw.replace(/\\/g, "/") : "";
  const base = text.split("/").pop() ?? "";
  const safe = base.replace(/[\u0000-\u001f\u007f]/g, "_").replace(/^[.]+/, "").replace(/[. ]+$/g, "").slice(0, 180);
  return safe || fallback;
}

export type ImportRequestFile = { file_id: string; name: string; size: number; mime_type?: string; is_folder?: boolean };

/**
 * 校验 `files[]`。**服务端也拦**：上游的 100 文件 / 100 GiB 是前端常量
 * （INV-03 §E2-4），只在 UI 里拦会留下「服务端放宽了前端还拦着」的死角。
 */
export function parseImportFiles(input: unknown): ImportRequestFile[] {
  if (!Array.isArray(input) || input.length === 0) throw new CloudImportError("files_required", 400);
  if (input.length > MAX_IMPORT_FILES) throw new CloudImportError("too_many_files", 413);
  const seen = new Set<string>();
  const files: ImportRequestFile[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new CloudImportError("invalid_files", 400);
    const record = raw as Record<string, unknown>;
    const fileId = typeof record.file_id === "string" ? record.file_id.trim() : "";
    if (!fileId || fileId.length > 512) throw new CloudImportError("invalid_files", 400);
    if (record.is_folder === true) continue; // 目录本身不是导入目标，其子项会各自成条
    const size = Number(record.size);
    if (Number.isFinite(size) && size > MAX_IMPORT_FILE_BYTES) throw new CloudImportError("file_too_large", 413);
    if (seen.has(fileId)) continue;
    seen.add(fileId);
    files.push({
      file_id: fileId,
      name: safeName(record.name, `file-${files.length + 1}`),
      size: Number.isFinite(size) && size > 0 ? size : 0,
      mime_type: typeof record.mime_type === "string" ? record.mime_type : undefined,
      is_folder: false,
    });
  }
  if (!files.length) throw new CloudImportError("files_required", 400);
  return files;
}

export type ImportLink = { url: string; name?: string; folder_name?: string };

/**
 * 解析 `links[]`：`{url, name?, folder_name?}`（INV-03 §E1-1 链接导入体）。
 *
 * `unknown` 的链接当场拒（400 `unsupported_link`），不像上游那样先建任务
 * 再在轮询里报错 —— 用户点完立刻知道链接不认，比等 3s 更清楚。
 */
export function parseImportLinks(input: unknown): ImportLink[] {
  if (!Array.isArray(input) || input.length === 0) throw new CloudImportError("links_required", 400);
  if (input.length > MAX_LINK_IMPORTS) throw new CloudImportError("too_many_links", 413);
  const seen = new Set<string>();
  const links: ImportLink[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new CloudImportError("invalid_links", 400);
    const record = raw as Record<string, unknown>;
    const url = typeof record.url === "string" ? record.url.trim() : "";
    if (!url || url.length > 2048) throw new CloudImportError("invalid_links", 400);
    if (classifyCloudLink(url) === "unknown") throw new CloudImportError("unsupported_link", 400);
    if (seen.has(url)) continue;
    seen.add(url);
    links.push({
      url,
      name: typeof record.name === "string" ? record.name : undefined,
      folder_name: typeof record.folder_name === "string" ? record.folder_name : undefined,
    });
  }
  if (!links.length) throw new CloudImportError("links_required", 400);
  return links;
}

/** 建任务；返回的就是契约里唯一的 `import_id`。 */
export function createImportJob(input: {
  userId: string;
  provider: CloudProviderId;
  projectId: string;
  targetSegments: string[];
  files: Array<{ ref: string; name: string; size: number; folderName?: string }>;
}): string {
  sweep();
  const id = newId("imp");
  const now = Date.now();
  jobs.set(id, {
    id,
    userId: input.userId,
    provider: input.provider,
    projectId: input.projectId,
    targetSegments: input.targetSegments,
    createdAt: now,
    updatedAt: now,
    cancelled: false,
    files: input.files.map((file) => ({
      ref: file.ref,
      name: file.name,
      size: file.size,
      folderName: file.folderName ?? "",
      status: "pending",
      percent: 0,
      fileId: "",
      s3Path: "",
    })),
  });
  const job = jobs.get(id)!;
  // 立刻尝试推进：连了 provider 就真下载；没连就在毫秒级把任务标成失败，
  // 让 3s 轮询第一次就能拿到结论，而不是让用户等一个永远不动的进度条。
  void runner(job).catch(() => undefined);
  return id;
}

export function readImportJob(id: string): ImportJob | null {
  return jobs.get(id) ?? null;
}

export function listActiveImports(userId: string, importId?: string): CloudImportJobView[] {
  sweep();
  const mine = [...jobs.values()].filter((job) => job.userId === userId);
  const selected = importId ? mine.filter((job) => job.id === importId) : mine;
  return selected
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((job) => toImportView({ id: job.id, files: job.files.map(viewOf), errors: [] }));
}

export function cancelImport(userId: string, importId: string): boolean {
  const job = jobs.get(importId);
  if (!job || job.userId !== userId) return false;
  job.cancelled = true;
  job.updatedAt = Date.now();
  // 取消是终态：未开始的条目直接置 skipped，已完成的保持 completed。
  for (const file of job.files) {
    if (file.status === "pending" || file.status === "downloading") {
      file.status = "skipped";
      file.percent = 0;
    }
  }
  return true;
}

function viewOf(file: ImportFile): CloudImportFileView {
  return {
    name: file.name,
    status: file.status,
    percent: file.percent,
    file_id: file.fileId,
    s3_path: file.s3Path,
    size: file.size,
    folder_name: file.folderName,
  };
}
