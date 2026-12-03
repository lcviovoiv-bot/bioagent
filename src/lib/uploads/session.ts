import { createHash, randomUUID } from "crypto";
import { createReadStream } from "fs";
import { link, mkdir, open, readFile, rm } from "fs/promises";
import { dirname, extname } from "path";
import type { UploadSession } from "@prisma/client";
import { prisma } from "@/lib/db";
import { newId } from "@/lib/ids";
import { blobPath, inferInputKind, sha256, writeBlob, type InputKind } from "@/lib/files";
import { profileTableFile, type FileProfile } from "@/lib/data/profile";
import { ensureProject } from "@/lib/hpc/jobs";
import {
  ABSOLUTE_MAX_BYTES,
  chooseUploadStrategy,
  DIRECT_MAX_BYTES,
  OK_UPLOAD_EXTS,
  type UploadMethod,
} from "@/lib/uploads/strategy";

export class UploadError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
    this.name = "UploadError";
  }
}

// Invalid configuration fails closed instead of silently relaxing the limit.
export function uploadMaxBytes(): number {
  const raw = process.env.BIOMNI_MAX_UPLOAD_BYTES;
  if (raw === undefined) return 50 * 1024 * 1024;
  if (!/^[1-9]\d*$/.test(raw)) throw new UploadError("上传限额配置无效", 500);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value > 50 * 1024 * 1024) throw new UploadError("上传限额配置无效", 500);
  return value;
}
export function enforceUploadCap(size: number | bigint): void {
  if (BigInt(size) > BigInt(uploadMaxBytes())) throw new UploadError("文件超过上传限额", 413);
}

/**
 * 分片通道的单文件上限。
 *
 * 默认继承 `uploadMaxBytes()`（50MB，fail-closed）：公开部署在不显式放开
 * 分片限额时，不能因为走分片通道而绕过 50MB 落盘红线（`tests/uploads.test.ts`
 * 与 `tests/public-upload-cap.test.ts` 共同钉死）。具备大盘或对象存储的部署
 * 可显式设置 `BIOMNI_MAX_MULTIPART_BYTES`（范围 `[uploadMaxBytes(), 50GB]`，
 * `INV-03` §4.6：比上游 100GiB 更保守，符合本项目磁盘现实），同时直传通道
 * 仍受 `uploadMaxBytes()`（≤50MB）约束。
 *
 * 两者都 fail closed：环境变量非法直接 500，不静默放宽。
 */
export function multipartMaxBytes(): number {
  const base = uploadMaxBytes();
  const raw = process.env.BIOMNI_MAX_MULTIPART_BYTES;
  if (raw === undefined) return base;
  if (!/^[1-9]\d*$/.test(raw)) throw new UploadError("分片限额配置无效", 500);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < base || value > ABSOLUTE_MAX_BYTES) {
    throw new UploadError("分片限额配置无效", 500);
  }
  return value;
}
export function enforceMultipartCap(size: number | bigint): void {
  if (BigInt(size) > BigInt(multipartMaxBytes())) throw new UploadError("文件超过分片上传限额", 413);
}

export type DirectUploadProfile = {
  name: string;
  declaredKind: string;
  detectedKind: string;
  kindChanged: boolean;
  rows: number;
  cols: number;
  headers: string[];
  samples?: string[];
  groups?: Record<string, number>;
  issues: FileProfile["issues"];
  suggestedPipeline?: string;
  summary: string;
  cleaned: boolean;
};

function parseReceived(json: string): number[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n >= 0) : [];
  } catch {
    return [];
  }
}

function extAllowed(name: string) {
  const ext = extname(name || "").toLowerCase();
  const lower = name.toLowerCase();
  if (lower.endsWith(".fastq.gz") || lower.endsWith(".fq.gz")) return true;
  if (!ext) return true;
  return OK_UPLOAD_EXTS.has(ext);
}

export function serializeFile(rec: {
  id: string;
  projectId: string;
  kind: string;
  name: string;
  relPath: string;
  mime: string;
  size: bigint | number;
  sha256: string;
  uploadMethod?: string;
  byteFidelity?: string;
  createdAt: Date;
}) {
  return {
    ...rec,
    size: typeof rec.size === "bigint" ? Number(rec.size) : rec.size,
    sizeBytes: String(rec.size),
    uploadMethod: rec.uploadMethod || "direct",
    byteFidelity: rec.byteFidelity || "",
  };
}

/**
 * Prisma uploadSession rows carry `sizeBytes: BigInt`; JSON.stringify on a
 * BigInt throws `Do not know how to serialize a BigInt`. completeUploadSession
 * used to return the raw row, so the merge itself succeeded (file created,
 * staging cleaned) yet the route responded 500 and the UI reported
 * 合并分片失败 — and the idempotent retry path 500'd the same way.
 */
export function serializeSession(rec: {
  id: string;
  userId: string;
  projectId: string;
  name: string;
  mime: string;
  sizeBytes: bigint | number;
  method: string;
  partSize: number;
  partCount: number;
  status: string;
  receivedJson: string;
  fileId: string | null;
  relPath: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    ...rec,
    sizeBytes: typeof rec.sizeBytes === "bigint" ? Number(rec.sizeBytes) : rec.sizeBytes,
  };
}

export function publicProfile(profile: FileProfile | null, cleaned: boolean): DirectUploadProfile | null {
  if (!profile) return null;
  return {
    name: profile.name,
    declaredKind: profile.declaredKind,
    detectedKind: profile.detectedKind,
    kindChanged: profile.kindChanged,
    rows: profile.rows,
    cols: profile.cols,
    headers: profile.headers,
    samples: profile.samples,
    groups: profile.groups,
    issues: profile.issues,
    suggestedPipeline: profile.suggestedPipeline,
    summary: profile.summary,
    cleaned,
  };
}

export async function ownedUploadProject(userId: string, projectId?: string) {
  if (projectId === undefined) return ensureProject(userId);
  if (typeof projectId !== "string" || !projectId) throw new UploadError("invalid_project");
  const project = await prisma.project.findFirst({ where: { id: projectId, userId } });
  if (!project) throw new UploadError("project_not_found", 404);
  return project;
}

function uploadDisplayName(name: string) {
  if (name.length > 1024 || /[\\:\x00-\x1f\x7f]/.test(name) ||
      name.split("/").some(part => !part || part === "." || part === ".." || part.length > 255)) {
    throw new UploadError("invalid_file_name");
  }
  return name;
}

export async function initUploadSession(input: {
  userId: string;
  name: string;
  sizeBytes: number;
  mime?: string;
  /** 显式写入目标。缺省沿用旧行为（最早创建的项目）。 */
  projectId?: string | null;
  /**
   * 显式会话 id。批量上传用它承载 `idempotency_key`（见 `uploads/batch.ts`
   * 的 `deterministicUploadId`）：同一个 key 重发必得同一个会话，已传分片
   * 不会变成孤儿。缺省仍是随机 id，旧调用方行为不变。
   */
  id?: string;
}) {
  uploadDisplayName(input.name);
  const sizeBytes = input.sizeBytes;
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    throw new UploadError("请提供有效的文件大小");
  }
  // 通道决定上限：直传受公开 50MB 限额；分片受 `multipartMaxBytes()`（默认
  // 继承 `uploadMaxBytes()`，仅在显式配置 `BIOMNI_MAX_MULTIPART_BYTES` 时放宽
  // 到 ≤50GB）。先判上限再选通道，确保超限统一回 413。
  if (sizeBytes <= DIRECT_MAX_BYTES) enforceUploadCap(sizeBytes);
  else enforceMultipartCap(sizeBytes);
  if (sizeBytes > ABSOLUTE_MAX_BYTES) {
    throw new UploadError(`单文件不能超过 ${ABSOLUTE_MAX_BYTES} 字节`, 413);
  }
  const strategy = chooseUploadStrategy(sizeBytes);
  if (!extAllowed(input.name)) {
    throw new UploadError("暂不支持该扩展名");
  }

  const project = await ensureProject(input.userId, { projectId: input.projectId });
  const id = input.id || newId("upl");
  const stagingRel = `${input.userId}/${project.id}/staging/${id}`;

  if (strategy.method !== "direct") {
    await mkdir(blobPath([input.userId, project.id, "staging", id, "parts"]), { recursive: true });
  }

  const session = await prisma.uploadSession.create({
    data: {
      id,
      userId: input.userId,
      projectId: project.id,
      name: input.name,
      mime: input.mime || "application/octet-stream",
      sizeBytes: BigInt(sizeBytes),
      method: strategy.method,
      partSize: strategy.partSize,
      partCount: strategy.partCount,
      status: strategy.method === "direct" ? "ready_direct" : "pending",
      relPath: stagingRel,
    },
  });

  return { session, strategy };
}

export function validateUploadPartSession(
  session: UploadSession | null, userId: string, partNumber: number,
): asserts session is UploadSession {
  if (!session || session.userId !== userId) throw new UploadError("上传会话不存在", 404);
  // 分片通道的上限是 `multipartMaxBytes()`（50GB），不是公开直传的 50MB。
  enforceMultipartCap(session.sizeBytes);
  if (session.status === "completed") throw new UploadError("上传已完成");
  if (session.method !== "chunked" && session.method !== "object_store") {
    throw new UploadError("直传会话请走 /api/files");
  }
  if (!["pending", "uploading"].includes(session.status)) throw new UploadError("上传状态不可用", 409);
  if (!Number.isInteger(partNumber) || partNumber < 0 || partNumber >= session.partCount) {
    throw new UploadError("分片序号无效");
  }
  if (!Number.isSafeInteger(session.partSize) || session.partSize <= 0 || BigInt(session.partSize) > session.sizeBytes) {
    throw new UploadError("分片大小无效", 409);
  }
}

export async function putUploadPart(input: {
  userId: string;
  uploadId: string;
  partNumber: number;
  body: Buffer;
}) {
  const session = await prisma.uploadSession.findUnique({ where: { id: input.uploadId } });
  validateUploadPartSession(session, input.userId, input.partNumber);
  const maxPart = session.partSize;
  if (input.body.length > maxPart) {
    throw new UploadError(`分片不能超过 ${maxPart} 字节`);
  }
  if (input.partNumber < session.partCount - 1 && input.body.length !== maxPart) {
    throw new UploadError("非末片长度必须等于分片大小");
  }
  if (input.partNumber === session.partCount - 1) {
    const expected = session.sizeBytes - BigInt(session.partCount - 1) * BigInt(maxPart);
    // Reject a truncated retry before it overwrites an already accepted part.
    if (BigInt(input.body.length) !== expected) {
      throw new UploadError(`末片长度必须等于 ${expected} 字节`);
    }
  }

  const partPath = blobPath([session.userId, session.projectId, "staging", session.id, "parts", String(input.partNumber)]);
  await mkdir(dirname(partPath), { recursive: true });
  // Publish a complete part without ever overwriting a previously accepted
  // part. A retry may repeat bytes, but it cannot silently change the input.
  const temporary = `${partPath}.${randomUUID()}.tmp`;
  const handle = await open(temporary, "wx");
  try {
    await handle.writeFile(input.body);
    await handle.close();
    try {
      await link(temporary, partPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (!(await readFile(partPath)).equals(input.body)) {
        throw new UploadError("分片内容与已接收内容不同，请重新发起上传", 409);
      }
    }
  } finally {
    await handle.close();
    await rm(temporary, { force: true });
  }

  // Different parts may reach multiple workers at once. Merge against the
  // current JSON pre-image rather than overwriting another worker's receipt.
  let current = session;
  for (let attempt = 0; attempt < 8; attempt++) {
    if (current.userId !== input.userId) throw new UploadError("上传会话不存在", 404);
    if (!["pending", "uploading"].includes(current.status)) {
      throw new UploadError("上传状态已变化，请刷新后重试", 409);
    }
    const received = new Set(parseReceived(current.receivedJson));
    received.add(input.partNumber);
    const updated = await prisma.uploadSession.updateMany({
      where: {
        id: current.id, userId: input.userId, receivedJson: current.receivedJson,
        status: { in: ["pending", "uploading"] },
      },
      data: { receivedJson: JSON.stringify([...received].sort((a, b) => a - b)), status: "uploading" },
    });
    const next = await prisma.uploadSession.findUnique({ where: { id: session.id } });
    if (!next || next.userId !== input.userId) throw new UploadError("上传会话不存在", 404);
    if (updated.count === 1) {
      return { session: serializeSession(next), received: [...new Set(parseReceived(next.receivedJson))].sort((a, b) => a - b) };
    }
    current = next;
  }
  // Leave the bytes available for a retry; deleting them could remove a
  // concurrent successful upload's part.
  throw new UploadError("分片登记冲突，请重试", 409);
}

async function assembleParts(session: {
  id: string;
  userId: string;
  projectId: string;
  partCount: number;
  name: string;
  sizeBytes: bigint;
}) {
  const ext = extname(session.name || "").toLowerCase() || ".bin";
  const stored = `${session.id}${ext}`;
  const finalRelParts = [session.userId, session.projectId, "in", stored];
  const finalPath = blobPath(finalRelParts);
  await mkdir(dirname(finalPath), { recursive: true });
  const tmp = `${finalPath}.${randomUUID()}.tmp`;

  const hash = createHash("sha256");
  const out = await open(tmp, "wx");
  let total = BigInt(0);

  try {
    for (let i = 0; i < session.partCount; i++) {
      const partPath = blobPath([session.userId, session.projectId, "staging", session.id, "parts", String(i)]);
      const rs = createReadStream(partPath);
      for await (const chunk of rs) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += BigInt(buf.length);
        hash.update(buf);
        await out.writeFile(buf);
      }
    }
    await out.close();
    if (total !== session.sizeBytes) {
      throw new UploadError(`组装后大小不符：期望 ${session.sizeBytes} 实际 ${total}`);
    }
    const digest = hash.digest("hex");
    try {
      // Another completion may already have published the same final path.
      // Never replace it, even if this assembler read a stale staging tree.
      await link(tmp, finalPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existingHash = createHash("sha256");
      let existingSize = BigInt(0);
      for await (const chunk of createReadStream(finalPath)) {
        existingSize += BigInt(chunk.length);
        existingHash.update(chunk);
      }
      if (existingSize !== total || existingHash.digest("hex") !== digest) {
        throw new UploadError("最终文件内容冲突，请重试或重新发起上传", 409);
      }
    }
    return { finalRelParts, stored, digest, size: total };
  } finally {
    await out.close();
    await rm(tmp, { force: true });
  }
}

async function completedUploadResult(
  session: UploadSession,
  client: Pick<typeof prisma, "projectFile"> = prisma,
) {
  if (session.status !== "completed") return null;
  const file = await client.projectFile.findFirst({ where: { id: session.fileId, projectId: session.projectId } });
  if (!file) throw new UploadError("已完成上传的文件记录不可用", 409);
  // A replay of an already completed session is not a content duplicate.
  return { session: serializeSession(session), file: serializeFile(file), duplicate: false };
}

export async function completeUploadSession(input: { userId: string; uploadId: string }) {
  const session = await prisma.uploadSession.findUnique({ where: { id: input.uploadId } });
  if (!session || session.userId !== input.userId) {
    throw new UploadError("上传会话不存在", 404);
  }
  const replay = await completedUploadResult(session);
  if (replay) return replay;
  enforceMultipartCap(session.sizeBytes);
  if (session.method === "direct") {
    throw new UploadError("直传请使用 /api/files");
  }
  if (!["pending", "uploading"].includes(session.status)) throw new UploadError("上传状态不可完成", 409);

  const received = parseReceived(session.receivedJson);
  if (received.length !== session.partCount) {
    throw new UploadError(`分片未齐：已收 ${received.length}/${session.partCount}`);
  }
  for (let i = 0; i < session.partCount; i++) {
    if (!received.includes(i)) throw new UploadError(`缺少分片 ${i}`);
  }

  let result;
  try {
    const assembled = await assembleParts(session);
    const rel = `${session.userId}/${session.projectId}/in/${assembled.stored}`;
    result = await prisma.$transaction(async (tx) => {
      // The claim is never committed separately from its file binding. A
      // failed registration rolls back instead of stranding a completing row.
      const claimed = await tx.uploadSession.updateMany({
        where: { id: session.id, userId: input.userId, receivedJson: session.receivedJson, status: { in: ["pending", "uploading"] } },
        data: { status: "completed" },
      });
      if (!claimed.count) {
        const current = await tx.uploadSession.findUnique({ where: { id: session.id } });
        if (!current || current.userId !== input.userId) throw new UploadError("上传会话不存在", 404);
        const completed = await completedUploadResult(current, tx);
        if (completed) return completed;
        throw new UploadError("上传完成状态冲突，请重试", 409);
      }
      const existing = await tx.projectFile.findFirst({
        where: { projectId: session.projectId, sha256: assembled.digest }, orderBy: { createdAt: "desc" },
      });
      // Same bytes as an existing file: reuse the row and bump it, never publish
      // a second entry for one content address.
      const file = existing
        ? await tx.projectFile.update({ where: { id: existing.id }, data: { createdAt: new Date() } })
        : await tx.projectFile.create({ data: {
            projectId: session.projectId, kind: inferInputKind(session.name), name: session.name,
            relPath: rel, mime: session.mime, size: session.sizeBytes, sha256: assembled.digest, uploadMethod: session.method,
          } });
      const done = await tx.uploadSession.update({
        where: { id: session.id }, data: { status: "completed", fileId: file.id, relPath: file.relPath },
      });
      return { session: serializeSession(done), file: serializeFile(file), duplicate: Boolean(existing) };
    });
  } catch (error) {
    // A winner can clean staging while a slower assembler is still reading it.
    // Replay its committed file; neither assembler may replace final bytes.
    const current = await prisma.uploadSession.findUnique({ where: { id: session.id } });
    if (current?.userId === input.userId) {
      const completed = await completedUploadResult(current);
      if (completed) return completed;
    }
    throw error;
  }

  await rm(blobPath([session.userId, session.projectId, "staging", session.id]), {
    recursive: true,
    force: true,
  }).catch(() => undefined);

  return result;
}

export type DirectUploadResult = {
  file: ReturnType<typeof serializeFile>;
  profile: DirectUploadProfile | null;
  /**
   * true 表示这次上传的字节与云盘里已有文件完全相同：没有新建记录，只把原记录
   * 顶到列表最前。调用方据此给用户一句解释，否则「传了但列表没变」看起来像失败。
   */
  duplicate: boolean;
};

export async function saveDirectUpload(input: {
  userId: string;
  file: File;
  preserveBytes?: boolean;
  /** 显式写入目标。缺省沿用旧行为（最早创建的项目）。 */
  projectId?: string | null;
  /** 云盘目录：上传后直接落进该目录，而不是先传根目录再搬移。 */
  folderId?: string;
  /** 浏览器给出的相对路径（整目录上传时保留子目录结构）。 */
  relativePath?: string;
}): Promise<DirectUploadResult> {
  const name = uploadDisplayName(input.relativePath ?? input.file.name);
  if (input.relativePath && name.split("/").at(-1) !== input.file.name) throw new UploadError("invalid_relative_path");
  const size = input.file.size;
  if (!Number.isSafeInteger(size) || size <= 0) throw new UploadError("请提供有效的文件大小", 400);
  enforceUploadCap(size);
  const strategy = chooseUploadStrategy(size);
  if (strategy.method !== "direct") {
    throw new UploadError(`体积 ${size} 请先 POST /api/uploads/init 走 ${strategy.method}`);
  }
  if (!extAllowed(name)) {
    throw new UploadError("首期扩展名受限");
  }
  const project = await ensureProject(input.userId, { projectId: input.projectId });
  const folder = input.folderId ? await prisma.projectFile.findFirst({
    where: { id: input.folderId, projectId: project.id, kind: "folder" }, select: { relPath: true },
  }) : null;
  if (input.folderId && !folder) throw new UploadError("folder_not_found", 404);
  const directory = folder?.relPath ?? [input.userId, project.id, "in"].join("/");
  // P0-1: the bytes on disk are the bytes the user sent. Profiling is derived
  // data (cached in `profileJson`); it must never replace the original file —
  // that is what turned commas into tabs and `id` into `sample` on download.
  const buf = Buffer.from(await input.file.arrayBuffer());
  let kind = inferInputKind(name);
  let profile: FileProfile | null = null;

  if (/\.(tsv|csv|txt)$/i.test(name)) {
    const raw = buf.toString("utf8");
    profile = profileTableFile({ name, text: raw, declaredKind: kind as InputKind });
    kind = profile.detectedKind;
  }

  const digest = sha256(buf);
  const id = digest.slice(0, 12);
  const ext = extname(name || "").toLowerCase();
  // Different display names may have identical bytes. Each new logical input
  // owns its blob so deleting one cannot invalidate a sibling's attachment.
  const stored = id + "-" + createHash("sha256").update(name).digest("hex").slice(0, 16) + (ext || ".tsv");
  const rel = directory + "/" + stored;
  const profileJson = profile ? JSON.stringify(publicProfile(profile, false)) : "";
  // One visible row per file name: re-uploading the same bytes bumps it, and
  // uploading different bytes under the same name replaces it (Biomni keeps a
  // single row for `qa_duplicate.txt`). Different names are separate rows even
  // when the content matches, so a renamed copy stays findable by its own name.
  const candidates = await prisma.projectFile.findMany({
    where: { projectId: project.id, name, uploadMethod: "direct", relPath: { startsWith: directory + "/" } },
    orderBy: { createdAt: "desc" },
  });
  const sameName = candidates.find(row => row.relPath.slice(0, row.relPath.lastIndexOf("/")) === directory);
  if (sameName && sameName.sha256 === digest) {
    const bumped = await prisma.projectFile.update({
      where: { id: sameName.id },
      data: { createdAt: new Date(), profileJson, byteFidelity: "exact" },
    });
    return { file: serializeFile(bumped), profile: publicProfile(profile, false), duplicate: true };
  }
  if (sameName) {
    await writeBlob([rel], buf);
    const replaced = await prisma.projectFile.update({
      where: { id: sameName.id },
      data: {
        kind,
        relPath: rel,
        mime: input.file.type || "text/plain",
        size: BigInt(buf.length),
        sha256: digest,
        byteFidelity: "exact",
        profileJson,
        createdAt: new Date(),
      },
    });
    return { file: serializeFile(replaced), profile: publicProfile(profile, false), duplicate: false };
  }
  await writeBlob([rel], buf);
  const rec = await prisma.projectFile.create({
    data: {
      projectId: project.id,
      kind,
      name,
      relPath: rel,
      mime: input.file.type || "text/plain",
      size: BigInt(buf.length),
      sha256: digest,
      uploadMethod: "direct",
      byteFidelity: "exact",
      profileJson,
    },
  });
  return { file: serializeFile(rec), profile: publicProfile(profile, false), duplicate: false };
}

/** Delete an uploaded file: the DB row is the source of truth, the blob
 * unlink is best-effort (a Windows file lock must not fail the delete). */
export async function deleteProjectFile(input: { userId: string; fileId: string }) {
  const file = await prisma.projectFile.findUnique({
    where: { id: input.fileId },
    include: { project: { select: { userId: true } } },
  });
  if (!file || file.project.userId !== input.userId) {
    throw new UploadError("文件不存在", 404);
  }
  await prisma.projectFile.delete({ where: { id: file.id } });
  await rm(blobPath([file.relPath]), { force: true }).catch(() => undefined);
  return { ok: true };
}

/** Stream a Request body into a Buffer with size guard (for parts only). */
export async function readBodyBuffer(req: Request, maxBytes: number): Promise<Buffer> {
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > maxBytes) {
        // Cancel without awaiting an upstream implementation that may never
        // resolve its cancellation promise. Stop reading immediately.
        void reader.cancel().catch(() => undefined);
        throw new UploadError(`请求体超过 ${maxBytes} 字节`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
}

export function methodOf(sessionMethod: string): UploadMethod {
  if (sessionMethod === "chunked" || sessionMethod === "object_store" || sessionMethod === "direct") {
    return sessionMethod;
  }
  return "chunked";
}

/**
 * Same-name re-uploads of one logical file: the newest record per filename wins.
 * Chat listing, plan auto-bind, and the task-card picker do not use this.
 * Those paths dedupe by relPath so two jobs that both wrote `results/demo-note.txt`
 * stay distinct. See `src/lib/uploads/project-files.ts`.
 */
export function latestFilesByName<T extends { name: string; createdAt: Date }>(files: T[]): T[] {
  const byName = new Map<string, T>();
  for (const f of files) {
    const prev = byName.get(f.name);
    if (!prev || f.createdAt.getTime() > prev.createdAt.getTime()) byName.set(f.name, f);
  }
  return [...byName.values()];
}
