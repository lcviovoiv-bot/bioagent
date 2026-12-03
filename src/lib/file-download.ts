/**
 * Shared registered-blob download boundary.
 *
 * Both the product download route (`/api/files/[...path]`) and the public API
 * (`GET /api/v1/experimental/files/{file_id}/content`) serve bytes from `blobs/`.
 * The ownership lookup stays with each caller (session cookie vs bearer key), but
 * the filesystem boundary is exactly this: every component is checked against
 * symlinks/junctions, the resolved path must stay inside the owner's root, and the
 * final open uses `O_NOFOLLOW` so a link swapped in after validation is refused.
 *
 * This is not atomic against directory replacement and cannot detect hard links
 * to files elsewhere in the filesystem; the registration row is the authority.
 *
 * 本文件同时承载「批量下载」的边界（INV-03 §4.3）：签名下载票据、SSE 空闲
 * 超时、流式 ZIP 写出。三条都不许绕开上面的单文件校验——打包只是把它们串
 * 成一串，多文件的授权判定仍然逐个走 `ProjectFile` → `resolveProjectAccess`。
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { lstat, mkdir, open, realpath, rm } from "node:fs/promises";
import { dirname, isAbsolute, relative, sep } from "node:path";
import { Readable } from "node:stream";

import { resolveRunArtifactBytes } from "@/lib/agent/runtime/artifact-storage";
import { prisma } from "@/lib/db";
import { blobPath, blobRoot } from "@/lib/files";
import { stripUserPrefix } from "@/lib/files/archive";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";
import { uploadSecret } from "@/lib/object-store";

export function figureMediaType(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".tsv") || lower.endsWith(".txt")) return "text/plain";
  return "application/octet-stream";
}

/** Split a stored relative path into blob components, rejecting unsafe segments. */
export function safeBlobSegments(relPath: string): string[] | null {
  if (typeof relPath !== "string" || !relPath.trim()) return null;
  const segments = relPath.split(/[\\/]+/);
  if (segments.some((segment) => !segment || segment === "." || segment === ".." || /[/\\:\u0000-\u001f\u007f]/.test(segment))) {
    return null;
  }
  return segments;
}

function inside(root: string, target: string): boolean {
  const within = relative(root, target);
  return Boolean(within) && !isAbsolute(within) && within !== ".." && !within.startsWith(`..${sep}`);
}

/**
 * Read one owner's blob after validating every path component. Returns null
 * (never throws) when any check fails, so callers answer 404 without disclosing
 * which check refused.
 */
export async function readOwnedBlob(input: { userId: string; segments: string[] }): Promise<Buffer | null> {
  const { userId, segments } = input;
  if (!segments.length || segments[0] !== userId) return null;
  try {
    const rootInfo = await lstat(blobRoot());
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) return null;
    for (let i = 1; i <= segments.length; i++) {
      const info = await lstat(blobPath(segments.slice(0, i)));
      if (info.isSymbolicLink() || (i === segments.length ? !info.isFile() : !info.isDirectory())) return null;
    }
    const root = await realpath(blobRoot());
    const userRoot = await realpath(blobPath([userId]));
    if (!inside(root, userRoot)) return null;
    const filePath = await realpath(blobPath(segments));
    if (!inside(userRoot, filePath)) return null;
    const handle = await open(
      blobPath(segments),
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
    try {
      if (!(await handle.stat()).isFile()) return null;
      return await handle.readFile();
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/** Safe `Content-Disposition` for a download (quotes and controls removed). */
export function contentDisposition(filename: string, inline = false): string {
  // ASCII fallback for old clients plus RFC 5987 `filename*` so a Chinese file
  // name survives instead of turning into `___`. Same shape the artifact route
  // already used; both now share this implementation.
  const safe = Array.from(
    (filename || "file")
      .toWellFormed()
      .replace(/[\u0000-\u001f\u007f"\\/]/g, "_")
      .replace(/[. ]+$/g, ""),
  ).slice(0, 180).join("") || "file";
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_");
  const encoded = encodeURIComponent(safe).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

// ---------------------------------------------------------------------------
// 批量下载：ZIP32 流式写出
// ---------------------------------------------------------------------------

/**
 * 整个打包体积上限。ZIP32 的边界是 4 GiB，这里取 `4 GiB - 1`：
 * 超过就必须上 ZIP64，而 ZIP64 的每条边都缺少真实读者验证（JSZip 读取器
 * 支持有限）。宁可在 413 上说清楚，也不产出别人打不开的包。
 */
export const MAX_BULK_BYTES = 4 * 1024 ** 3 - 1;
/** 单个条目同样受 ZIP32 限制。 */
export const MAX_BULK_ENTRY_BYTES = 4 * 1024 ** 3 - 1;
/** 一次打包最多多少个条目（与上传/下载 UI 的批次感一致）。 */
export const MAX_BULK_ENTRIES = 2000;

export class BulkDownloadError extends Error {
  constructor(
    public code: "bad_request" | "not_found" | "too_large" | "too_many" | "storage_unavailable" | "expired",
    public status: 400 | 404 | 410 | 413,
  ) {
    super(code);
    this.name = "BulkDownloadError";
  }
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();

function crc32(chunk: Buffer, seed = 0): number {
  let crc = seed ^ -1;
  for (let i = 0; i < chunk.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ chunk[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

/** 固定时间戳，保证「同一个文件集下载两次」得到逐字节相同的包。 */
const ZIP_DOS_TIME = 0;
const ZIP_DOS_DATE = ((1980 - 1980) << 9) | (1 << 5) | 2; // 1980-01-02

export type ZipEntry = {
  /** 包内路径（已去掉用户前缀，保留目录结构）。 */
  name: string;
  /** 字节数；写出前必须已知（ZIP32 + 数据描述符的组合要求）。 */
  size: number;
  /** 整块读（≤几十 MB 的产物走这条最简单）。 */
  read?: () => Promise<Buffer>;
  /**
   * 流式读。**大文件必须走这条**：一次 `readFile` 一个 3GB 的 BAM 会直接
   * 把进程打到 OOM，而打包本身只是搬运字节。与 `read` 二选一。
   */
  open?: () => AsyncIterable<Buffer>;
};

function u32(value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeUInt32LE(value >>> 0, 0);
  return buf;
}

function u16(value: number): Buffer {
  const buf = Buffer.alloc(2);
  buf.writeUInt16LE(value & 0xffff, 0);
  return buf;
}

type CentralRecord = { name: Buffer; crc: number; size: number; offset: number };

/**
 * 顺序产出 STORE（不压缩）ZIP 的字节块。不压缩是有意的：输入多是 CSV / 已
 * 压缩产物，DEFLATE 会把 30 分钟空闲预算烧在 CPU 上，STORE 换来的是「进度
 * 与字节严格同速」。
 *
 * 每个条目用数据描述符（bit 3）先写数据、后写 CRC，避免为算 CRC 把文件读两
 * 遍；中央目录写真实值，因此任何按目录读取的工具都能正常解包。
 */
async function* zipChunks(entries: ZipEntry[]): AsyncGenerator<Buffer> {
  let offset = 0;
  const central: CentralRecord[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    if (entry.size > MAX_BULK_ENTRY_BYTES) throw new BulkDownloadError("too_large", 413);
    const name = entry.name.replace(/^\/+/, "");
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const nameBytes = Buffer.from(name, "utf8");
    const localOffset = offset;
    const header = Buffer.concat([
      u32(0x04034b50),
      u16(20),
      u16(0x0808), // 数据描述符 + UTF-8 文件名
      u16(0), // STORE
      u16(ZIP_DOS_TIME),
      u16(ZIP_DOS_DATE),
      u32(0),
      u32(0),
      u32(0),
      u16(nameBytes.length),
      u16(0),
      nameBytes,
    ]);
    yield header;
    offset += header.length;

    // 逐块累加 CRC 与字节数：既不把整个文件读进内存，又能在写出过程中
    // 发现「行里的 size 与真实字节不符」。总数超 4GiB 立即失败（ZIP32 边界）。
    let crc = 0;
    let written = 0;
    if (entry.open) {
      for await (const chunk of entry.open()) {
        written += chunk.length;
        if (written > entry.size) throw new BulkDownloadError("not_found", 404);
        if (offset + chunk.length > MAX_BULK_BYTES) throw new BulkDownloadError("too_large", 413);
        crc = crc32(chunk, crc);
        yield chunk;
        offset += chunk.length;
      }
    } else if (entry.read) {
      const bytes = await entry.read();
      written = bytes.length;
      if (offset + bytes.length > MAX_BULK_BYTES) throw new BulkDownloadError("too_large", 413);
      crc = crc32(bytes);
      yield bytes;
      offset += bytes.length;
    }
    if (written !== entry.size) {
      // 行的 size 与 blob 实际大小不符：宁可整包失败，也不产出「下载下来是
      // 半个文件」的结果。
      throw new BulkDownloadError("not_found", 404);
    }
    const descriptor = Buffer.concat([u32(0x08074b50), u32(crc), u32(written), u32(written)]);
    yield descriptor;
    offset += descriptor.length;
    central.push({ name: nameBytes, crc, size: written, offset: localOffset });
  }

  if (central.length === 0) throw new BulkDownloadError("not_found", 404);

  const centralStart = offset;
  for (const record of central) {
    const recordBytes = Buffer.concat([
      u32(0x02014b50),
      u16(20),
      u16(20),
      u16(0x0808),
      u16(0),
      u16(ZIP_DOS_TIME),
      u16(ZIP_DOS_DATE),
      u32(record.crc),
      u32(record.size),
      u32(record.size),
      u16(record.name.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(record.offset),
      record.name,
    ]);
    yield recordBytes;
    offset += recordBytes.length;
  }
  const centralSize = offset - centralStart;
  yield Buffer.concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(central.length),
    u16(central.length),
    u32(centralSize),
    u32(centralStart),
    u16(0),
  ]);
}

/**
 * 去重 / 过滤 / 限额。放在写之前而不是写之中：`writeZipFile` 要返回**真实**
 * 条目数给 SSE 的 `complete` 事件，而 `zipChunks` 是生成器，无法回头报告
 * 「我到底写了几个」。
 */
export function planZipEntries(entries: ZipEntry[]): ZipEntry[] {
  const seen = new Set<string>();
  const planned: ZipEntry[] = [];
  for (const entry of entries) {
    const name = entry.name.replace(/^\/+/, "");
    if (!name || seen.has(name)) continue;
    if (entry.size > MAX_BULK_ENTRY_BYTES) throw new BulkDownloadError("too_large", 413);
    seen.add(name);
    planned.push({ ...entry, name });
    if (planned.length > MAX_BULK_ENTRIES) throw new BulkDownloadError("too_many", 413);
  }
  if (planned.length === 0) throw new BulkDownloadError("not_found", 404);
  return planned;
}

/** 把条目写进一个临时文件，返回体积与条目数（`complete` 事件要用）。 */
export async function writeZipFile(
  entries: ZipEntry[],
  outPath: string,
  onEntry?: (input: { index: number; name: string; bytes: number; total: number }) => void,
): Promise<{ count: number; bytes: number }> {
  const planned = planZipEntries(entries);
  await mkdir(dirname(outPath), { recursive: true });
  const handle = await open(outPath, "w");
  let bytes = 0;
  let index = 0;
  try {
    for await (const chunk of zipChunks(planned)) {
      await handle.write(chunk);
      bytes += chunk.length;
    }
  } catch (error) {
    await handle.close();
    await rm(outPath, { force: true }).catch(() => undefined);
    throw error;
  }
  await handle.close();
  // `onEntry` 只在成功时逐条回调：中途失败会整包删掉，进度不该再往上走。
  for (const entry of planned) {
    index += 1;
    onEntry?.({ index, name: entry.name, bytes: entry.size, total: planned.length });
  }
  return { count: planned.length, bytes };
}

/** 把条目直接变成可下载的流（结果包走这条：不落盘、不占内存）。 */
export function zipReadable(entries: ZipEntry[]): Readable {
  return Readable.from(zipChunks(planZipEntries(entries)));
}

// ---------------------------------------------------------------------------
// 下载令牌
// ---------------------------------------------------------------------------

/**
 * 两段式下载的令牌。`prepare` 返 `{token}`，浏览器拿着它直接 GET。
 *
 * 与上传令牌同一把钥匙（`uploadSecret()`）但**不同前缀**（`dl1`）：升级
 * 密钥时两类令牌一起失效，而互相之间不能串用 —— 上传令牌不该能换到一个
 * 下载链接。
 *
 * `ref` 是不透明载荷（场景相关：项目文件是项目 id，会话结果是 run id）；
 * 令牌只证明「这个用户被授权下载这个 ref」，不携带文件清单 —— 清单在
 * GET 时按 ref 重新解析，因此令牌无法被用来列举别人的文件。
 */
export type DownloadTokenPayload = {
  userId: string;
  kind: "files" | "results";
  ref: string;
  expiresAt: number;
  /** 一次性随机数：同一秒签出的两个令牌不相同，便于审计与去重。 */
  jti: string;
};

/** 结果包与项目包的有效期：10 分钟足够用户点完「下载」。 */
export const DOWNLOAD_TOKEN_TTL_MS = 10 * 60 * 1000;

export function signDownloadToken(input: Omit<DownloadTokenPayload, "jti"> & { jti?: string }): string {
  const jti = input.jti ?? randomBytes(8).toString("hex");
  const payload = `dl1|${input.userId}|${input.kind}|${input.ref}|${input.expiresAt}|${jti}`;
  const sig = createHmac("sha256", uploadSecret()).update(payload).digest("hex");
  return Buffer.from(`${payload}|${sig}`).toString("base64url");
}

export function verifyDownloadToken(token: string, now = Date.now()): DownloadTokenPayload | "expired" | null {
  try {
    const parts = Buffer.from(token, "base64url").toString("utf8").split("|");
    if (parts.length !== 7 || parts[0] !== "dl1") return null;
    const [, userId, kind, ref, expStr, jti, sig] = parts;
    if (!userId || !ref || !jti || (kind !== "files" && kind !== "results")) return null;
    const expiresAt = Number(expStr);
    if (!Number.isFinite(expiresAt)) return null;
    const expected = createHmac("sha256", uploadSecret()).update(`dl1|${userId}|${kind}|${ref}|${expiresAt}|${jti}`).digest("hex");
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    if (now > expiresAt) return "expired";
    return { userId, kind, ref, expiresAt, jti };
  } catch {
    return null;
  }
}

/** 会话结果直链：`GET` 这个 URL 就是浏览器下载，不经过 fetch+blob。 */
export function resultsDownloadUrl(token: string): string {
  return `/api/files/results/bulk-download?token=${encodeURIComponent(token)}`;
}

/**
 * `ref` 的三段：`runId~ids~name`。
 *
 * 令牌的 `ref` 里必须携带「这次要打包哪些产物」，否则 GET 阶段只能重新
 * 让用户传一遍 `result_ids`（浏览器直链没有请求体）。三段都用 `~` 分隔并
 * URL 编码 —— 令牌自身的分隔符是 `|`，不能混用。
 */
export function encodeResultsRef(input: { runId: string; resultIds?: string[]; name?: string }): string {
  // `encodeURIComponent` 不转义 `~`（它在 unreserved 集里），而 `~` 正是这里的
  // 分隔符 —— 文件名里带一个 `~` 就会把三段切成四段。必须手工补一次。
  const part = (value: string) => encodeURIComponent(value).replace(/~/g, "%7E");
  return [part(input.runId), part((input.resultIds ?? []).join(",")), part(input.name ?? "")].join("~");
}

export function decodeResultsRef(ref: string): { runId: string; resultIds: string[]; name: string } | null {
  const parts = ref.split("~");
  if (parts.length !== 3) return null;
  const [runId, ids, name] = parts.map((part) => decodeURIComponent(part));
  if (!runId) return null;
  return { runId, resultIds: ids ? ids.split(",").filter(Boolean) : [], name };
}

// ---------------------------------------------------------------------------
// 项目文件 → ZIP 条目
// ---------------------------------------------------------------------------

/** `ProjectFile.relPath` 存的是整条路径；调用方可能给相对自己的短路径。 */
function pathShapes(userId: string, raw: string): { normalized: string; candidate: string } {
  const normalized = raw.replace(/\\/g, "/").replace(/^\/+/, "");
  const candidate = normalized.startsWith(`${userId}/`) || !userId ? normalized : `${userId}/${normalized}`;
  return { normalized, candidate };
}

/**
 * 解析一条项目文件路径 → ZIP 条目。
 *
 * 归属判定与 `src/lib/files/archive.ts` 同一口径：先按 relPath 找行，再用
 * `resolveProjectFileAccess` 判角色，最后要求「路径第一段 == 归属人」——
 * 否则压缩包里会混进别人的目录结构。
 *
 * 与 archive 的差别只有一处：这里**不读字节**，只拿到 size 与一个流式
 * 读取器，因此 100GB 的批次也不会驻留内存。
 */
async function resolveFileEntry(userId: string, raw: string): Promise<{ entry: ZipEntry; ownerId: string } | null> {
  const { normalized, candidate } = pathShapes(userId, raw);
  if (!normalized || normalized.length > 1024) return null;
  const shapesOf = (path: string) => [...new Set([path, path.replace(/\//g, "\\")])];
  const row =
    (await prisma.projectFile.findFirst({
      where: { relPath: { in: shapesOf(normalized) } },
      select: { projectId: true, relPath: true, sourceRef: true, name: true, size: true, kind: true },
    })) ??
    (candidate === normalized
      ? null
      : await prisma.projectFile.findFirst({
          where: { relPath: { in: shapesOf(candidate) } },
          select: { projectId: true, relPath: true, sourceRef: true, name: true, size: true, kind: true },
        }));
  if (!row || row.kind === "folder") return null;

  const access = await resolveProjectFileAccess(userId, row);
  if (!access) return null;
  const ownerId = access.project.userId;
  const relPath = row.relPath.replace(/\\/g, "/");
  if (relPath.split("/")[0] !== ownerId) return null;

  const segments = safeBlobSegments(relPath);
  if (!segments) return null;
  const size = Number(row.size);
  if (!Number.isFinite(size) || size < 0) return null;

  return {
    ownerId,
    entry: {
      name: stripUserPrefix(ownerId, relPath),
      size,
      // STORE 模式：字节原样搬运。`createReadStream` 是 async iterable，
      // 每次只驻留一个 64KB chunk。
      open: () => createReadStream(blobPath(segments)),
    },
  };
}

/** 一批项目文件路径 → 条目列表（跳过不可读的，绝不让一条失效行毁掉整包）。 */
export async function zipEntriesForFilePaths(userId: string, paths: string[]): Promise<{ entries: ZipEntry[]; skipped: string[] }> {
  if (!Array.isArray(paths) || paths.length === 0) throw new BulkDownloadError("bad_request", 400);
  if (paths.length > MAX_BULK_ENTRIES) throw new BulkDownloadError("too_many", 413);
  const entries: ZipEntry[] = [];
  const skipped: string[] = [];
  let total = 0;
  for (const raw of paths) {
    if (typeof raw !== "string") throw new BulkDownloadError("bad_request", 400);
    const resolved = await resolveFileEntry(userId, raw);
    if (!resolved) {
      skipped.push(raw);
      continue;
    }
    total += resolved.entry.size;
    if (total > MAX_BULK_BYTES) throw new BulkDownloadError("too_large", 413);
    entries.push(resolved.entry);
  }
  if (!entries.length) throw new BulkDownloadError("not_found", 404);
  return { entries, skipped };
}

/**
 * 会话结果 → 条目。产物是 `AgentArtifact`（内容寻址，已 staged），
 * 单个体积受 `MAX_ARTIFACT_BYTES` 约束，因此走 `read()` 整块读即可；
 * 换成流式要改 `artifact-storage` 的接口，不在本分支范围。
 */
export async function zipEntriesForResults(input: {
  userId: string;
  runId: string;
  artifactIds?: string[];
}): Promise<{ entries: ZipEntry[] }> {
  const artifacts = await prisma.agentArtifact.findMany({
    where: { runId: input.runId, ...(input.artifactIds?.length ? { id: { in: input.artifactIds } } : {}) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, name: true, uri: true, sizeBytes: true, sha256: true },
  });
  if (!artifacts.length) throw new BulkDownloadError("not_found", 404);
  const entries: ZipEntry[] = [];
  for (const [index, artifact] of artifacts.entries()) {
    const name = (artifact.name || `result-${index + 1}`).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
    entries.push({
      name,
      size: Number(artifact.sizeBytes),
      read: () =>
        resolveRunArtifactBytes({
          runId: input.runId,
          uri: artifact.uri,
          sha256: artifact.sha256,
          sizeBytes: artifact.sizeBytes,
        }),
    });
  }
  return { entries };
}

// ---------------------------------------------------------------------------
// 批量下载作业（SSE + 直链）
// ---------------------------------------------------------------------------

/**
 * 作业状态。
 *
 * 上游把 ZIP 打完才回 `complete` 事件（`download_url` 指向一个已存在的
 * 包），所以服务端必须有「作业」这一层：SSE 只是进度通道，包在后台写盘。
 */
export type BulkJobStatus = "running" | "ready" | "failed" | "cancelled";

export type BulkJob = {
  id: string;
  userId: string;
  filename: string;
  outPath: string;
  status: BulkJobStatus;
  filesCount: number;
  size: number;
  error: string;
  createdAt: number;
  updatedAt: number;
  cancelled: boolean;
};

const BULK_JOB_TTL_MS = 6 * 60 * 60 * 1000;
const jobs = new Map<string, BulkJob>();

export function bulkJobCount(): number {
  return jobs.size;
}

/** 过期清理：包本身也在磁盘上，不清会一直占盘。 */
export async function sweepBulkJobs(now = Date.now()): Promise<void> {
  for (const [id, job] of jobs) {
    if (now - job.updatedAt < BULK_JOB_TTL_MS) continue;
    jobs.delete(id);
    await rm(job.outPath, { force: true }).catch(() => undefined);
  }
}

export function createBulkJob(input: { userId: string; filename: string; outPath: string }): BulkJob {
  const job: BulkJob = {
    id: `bdl_${randomBytes(9).toString("hex")}`,
    userId: input.userId,
    filename: input.filename,
    outPath: input.outPath,
    status: "running",
    filesCount: 0,
    size: 0,
    error: "",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    cancelled: false,
  };
  jobs.set(job.id, job);
  return job;
}

export function readBulkJob(id: string): BulkJob | null {
  return jobs.get(id) ?? null;
}

export function cancelBulkJob(input: { jobId: string; userId: string }): boolean {
  const job = jobs.get(input.jobId);
  if (!job || job.userId !== input.userId) return false;
  job.cancelled = true;
  job.status = "cancelled";
  job.updatedAt = Date.now();
  return true;
}

/**
 * 后台打包。`onProgress` 收到的是**逐条**回调，SSE 用它重置空闲计时器：
 * 30 分钟的预算是「空闲」而不是「总时长」，一个 40 分钟的合法大包不该被砍。
 */
export async function runBulkJob(
  job: BulkJob,
  entries: ZipEntry[],
  hooks: { onProgress?: (input: { index: number; name: string; total: number }) => void } = {},
): Promise<BulkJob> {
  try {
    const result = await writeZipFile(entries, job.outPath, (info) => {
      job.filesCount = info.index;
      hooks.onProgress?.(info);
    });
    if (job.cancelled) {
      await rm(job.outPath, { force: true }).catch(() => undefined);
      return job;
    }
    job.status = "ready";
    job.filesCount = result.count;
    job.size = result.bytes;
    job.updatedAt = Date.now();
    return job;
  } catch (error) {
    job.status = "failed";
    job.error = error instanceof BulkDownloadError ? error.code : "archive_unavailable";
    job.updatedAt = Date.now();
    await rm(job.outPath, { force: true }).catch(() => undefined);
    return job;
  }
}

/** 作业的下载直链（带令牌，有效期 10 分钟）。 */
export function bulkJobDownloadUrl(job: BulkJob): string {
  const token = signDownloadToken({
    userId: job.userId,
    kind: "files",
    ref: job.id,
    expiresAt: Date.now() + DOWNLOAD_TOKEN_TTL_MS,
  });
  return `/api/files/bulk-download/download?token=${encodeURIComponent(token)}`;
}

/**
 * 三条 SSE 路由（bulk-download / folders/move / results/copy-to-uploads）共用的
 * 框架。
 *
 * 之所以要抽出来：三处的「首字节立刻发 open、每发一次重置空闲计时、超时先发
 * error 再关流、关流后 send 变成 no-op」是同一套时序，写三遍就会有一份写错。
 * 这里的实现不碰 Next/Prisma，因此 `node:test` 可以直接断言帧字节与超时行为。
 */
export const SSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "private, no-store, no-transform",
  Connection: "keep-alive",
  // 关掉反向代理的响应缓冲，否则事件会攒到作业结束才一次性到达。
  "X-Accel-Buffering": "no",
};

/** 一帧 SSE。`data` 走 JSON，换行由 `\n\n` 收尾（缺了它浏览器不会派发）。 */
export function sseFrame(name: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
}

export type SseSender = {
  /** 发一帧；流已关闭时静默丢弃（客户端断开后不该抛）。 */
  send: (name: string, data: unknown) => void;
  /** 主动关流（幂等）。 */
  close: () => void;
  /** 是否已关闭 —— 长循环每轮都该查一次，否则会白跑几千条。 */
  readonly closed: boolean;
};

/**
 * 造一条带空闲超时的 SSE 流。
 *
 * `timeoutMs` 是**空闲**预算（最后一次 `send` 之后开始计时），不是总时长；
 * 超时后先发 `error: idle_timeout` 再关流 —— 只关不报，前端会以为流被网络
 * 掐断，从而无限重连。
 *
 * `onTimeout` 用于收尾（取消打包作业、清理临时文件）。
 */
export function sseStream(input: {
  timeoutMs: number;
  run: (sender: SseSender) => Promise<void>;
  onTimeout?: () => void;
}): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let idle: ReturnType<typeof setTimeout> | undefined;
      const close = () => {
        if (closed) return;
        closed = true;
        if (idle) clearTimeout(idle);
        try {
          controller.close();
        } catch {
          // 客户端已经断开：close 会抛，忽略即可。
        }
      };
      const send = (name: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(sseFrame(name, data));
        } catch {
          // enqueue 失败 = 对端没了，别再往计时器上挂新的一轮。
          closed = true;
          return;
        }
        if (idle) clearTimeout(idle);
        idle = setTimeout(() => {
          try {
            input.onTimeout?.();
          } catch {
            /* 收尾失败不该盖住 idle_timeout 这条错误 */
          }
          send("error", { error: "idle_timeout" });
          close();
        }, input.timeoutMs);
      };
      const sender: SseSender = {
        send,
        close,
        get closed() {
          return closed;
        },
      };
      try {
        await input.run(sender);
      } finally {
        close();
      }
    },
  });
}

export type FolderMoveRow = { relPath: string; kind: string };
export type FolderMoveStep = { from: string; to: string; kind: string };

/**
 * 目录搬家的路径计算（`folders/move/stream` 的纯计算部分）。
 *
 * 语义：`sourceRoot` 整棵子树平移到 `destRoot`，**保留内部层级**；行等于
 * `sourceRoot` 自身时 `to === destRoot`。同一位置（`from === to`）跳过 ——
 * 上游也在这种情况下静默略过而不是报错。
 *
 * 越界行（不以 `sourceRoot` 开头）一律丢弃：这些是 `startsWith` 前缀匹配
 * 的漏网之鱼（`proj1/out` 会命中 `proj1/out2/x`），搬它们等于动了别人的目录。
 */
export function planFolderMove(input: { sourceRoot: string; destRoot: string; rows: FolderMoveRow[] }): FolderMoveStep[] {
  const source = input.sourceRoot.replace(/\\/g, "/").replace(/\/+$/, "");
  const dest = input.destRoot.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!source || !dest) return [];
  const steps: FolderMoveStep[] = [];
  for (const row of input.rows) {
    const from = row.relPath.replace(/\\/g, "/");
    if (from !== source && !from.startsWith(`${source}/`)) continue;
    const rest = from === source ? "" : from.slice(source.length + 1);
    const to = rest ? `${dest}/${rest}` : dest;
    if (to === from) continue;
    steps.push({ from, to, kind: row.kind });
  }
  return steps;
}
