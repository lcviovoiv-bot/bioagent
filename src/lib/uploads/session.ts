import { createHash } from "crypto";
import { createReadStream, createWriteStream } from "fs";
import { mkdir, rename, rm, writeFile } from "fs/promises";
import { dirname, extname } from "path";
import { once } from "events";
import { prisma } from "@/lib/db";
import { newId } from "@/lib/ids";
import { blobPath, inferInputKind, sha256, writeBlob, type InputKind } from "@/lib/files";
import { profileTableFile, type FileProfile } from "@/lib/data/profile";
import { ensureProject } from "@/lib/hpc/jobs";
import {
  ABSOLUTE_MAX_BYTES,
  chooseUploadStrategy,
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
  createdAt: Date;
}) {
  return {
    ...rec,
    size: typeof rec.size === "bigint" ? Number(rec.size) : rec.size,
    sizeBytes: String(rec.size),
    uploadMethod: rec.uploadMethod || "direct",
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

export async function initUploadSession(input: {
  userId: string;
  name: string;
  sizeBytes: number;
  mime?: string;
}) {
  const sizeBytes = Math.round(input.sizeBytes);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    throw new UploadError("请提供有效的文件大小");
  }
  if (sizeBytes > ABSOLUTE_MAX_BYTES) {
    throw new UploadError(`单文件不能超过 ${ABSOLUTE_MAX_BYTES} 字节`);
  }
  if (!extAllowed(input.name)) {
    throw new UploadError("暂不支持该扩展名");
  }

  const strategy = chooseUploadStrategy(sizeBytes);
  const project = await ensureProject(input.userId);
  const id = newId("upl");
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

export async function putUploadPart(input: {
  userId: string;
  uploadId: string;
  partNumber: number;
  body: Buffer;
}) {
  const session = await prisma.uploadSession.findUnique({ where: { id: input.uploadId } });
  if (!session || session.userId !== input.userId) {
    throw new UploadError("上传会话不存在", 404);
  }
  if (session.status === "completed") {
    throw new UploadError("上传已完成");
  }
  if (session.method === "direct") {
    throw new UploadError("直传会话请走 /api/files");
  }
  if (!Number.isInteger(input.partNumber) || input.partNumber < 0 || input.partNumber >= session.partCount) {
    throw new UploadError("分片序号无效");
  }
  const maxPart = session.partSize;
  if (input.body.length > maxPart) {
    throw new UploadError(`分片不能超过 ${maxPart} 字节`);
  }
  if (input.partNumber < session.partCount - 1 && input.body.length !== maxPart) {
    throw new UploadError("非末片长度必须等于分片大小");
  }

  const partPath = blobPath([session.userId, session.projectId, "staging", session.id, "parts", String(input.partNumber)]);
  await mkdir(dirname(partPath), { recursive: true });
  await writeFile(partPath, input.body);

  const received = new Set(parseReceived(session.receivedJson));
  received.add(input.partNumber);
  const next = await prisma.uploadSession.update({
    where: { id: session.id },
    data: {
      receivedJson: JSON.stringify([...received].sort((a, b) => a - b)),
      status: "uploading",
    },
  });
  return { session: serializeSession(next), received: [...received].sort((a, b) => a - b) };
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
  const tmp = `${finalPath}.tmp`;
  await rm(tmp, { force: true });

  const hash = createHash("sha256");
  const out = createWriteStream(tmp);
  let total = BigInt(0);

  try {
    for (let i = 0; i < session.partCount; i++) {
      const partPath = blobPath([session.userId, session.projectId, "staging", session.id, "parts", String(i)]);
      const rs = createReadStream(partPath);
      for await (const chunk of rs) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += BigInt(buf.length);
        hash.update(buf);
        if (!out.write(buf)) {
          await once(out, "drain");
        }
      }
    }
    out.end();
    await once(out, "finish");
  } catch (e) {
    out.destroy();
    await rm(tmp, { force: true });
    throw e;
  }

  if (total !== session.sizeBytes) {
    await rm(tmp, { force: true });
    throw new UploadError(`组装后大小不符：期望 ${session.sizeBytes} 实际 ${total}`);
  }

  await rename(tmp, finalPath);
  return { finalRelParts, stored, digest: hash.digest("hex"), size: total };
}

export async function completeUploadSession(input: { userId: string; uploadId: string }) {
  const session = await prisma.uploadSession.findUnique({ where: { id: input.uploadId } });
  if (!session || session.userId !== input.userId) {
    throw new UploadError("上传会话不存在", 404);
  }
  if (session.status === "completed" && session.fileId) {
    const file = await prisma.projectFile.findUnique({ where: { id: session.fileId } });
    if (file) return { session: serializeSession(session), file: serializeFile(file) };
  }
  if (session.method === "direct") {
    throw new UploadError("直传请使用 /api/files");
  }

  const received = parseReceived(session.receivedJson);
  if (received.length !== session.partCount) {
    throw new UploadError(`分片未齐：已收 ${received.length}/${session.partCount}`);
  }
  for (let i = 0; i < session.partCount; i++) {
    if (!received.includes(i)) throw new UploadError(`缺少分片 ${i}`);
  }

  const assembled = await assembleParts(session);
  const rel = `${session.userId}/${session.projectId}/in/${assembled.stored}`;
  // Content-addressed idempotency (same as saveDirectUpload): re-uploading the
  // same bytes must not pile up duplicate list entries.
  const existing = await prisma.projectFile.findFirst({
    where: { projectId: session.projectId, sha256: assembled.digest },
    orderBy: { createdAt: "desc" },
  });
  const file =
    existing ??
    (await prisma.projectFile.create({
      data: {
        projectId: session.projectId,
        kind: inferInputKind(session.name),
        name: session.name,
        relPath: rel,
        mime: session.mime,
        size: session.sizeBytes,
        sha256: assembled.digest,
        uploadMethod: session.method,
      },
    }));

  const done = await prisma.uploadSession.update({
    where: { id: session.id },
    data: {
      status: "completed",
      fileId: file.id,
      relPath: rel,
    },
  });

  await rm(blobPath([session.userId, session.projectId, "staging", session.id]), {
    recursive: true,
    force: true,
  }).catch(() => undefined);

  return { session: serializeSession(done), file: serializeFile(file) };
}

export async function saveDirectUpload(input: { userId: string; file: File; preserveBytes?: boolean }) {
  const size = input.file.size;
  const strategy = chooseUploadStrategy(size);
  if (strategy.method !== "direct") {
    throw new UploadError(`体积 ${size} 请先 POST /api/uploads/init 走 ${strategy.method}`);
  }
  if (!extAllowed(input.file.name)) {
    throw new UploadError("首期扩展名受限");
  }
  const project = await ensureProject(input.userId);
  let buf = Buffer.from(await input.file.arrayBuffer());
  let kind = inferInputKind(input.file.name);
  let profile: FileProfile | null = null;
  let cleaned = false;

  if (/\.(tsv|csv|txt)$/i.test(input.file.name)) {
    const raw = buf.toString("utf8");
    profile = profileTableFile({ name: input.file.name, text: raw, declaredKind: kind as InputKind });
    kind = profile.detectedKind;
    if (input.preserveBytes !== true && profile.cleanedText && profile.cleanedText !== raw) {
      buf = Buffer.from(profile.cleanedText, "utf8");
      cleaned = true;
    }
  }

  const id = sha256(buf).slice(0, 12);
  const digest = sha256(buf);
  const ext = extname(input.file.name || "").toLowerCase();
  const stored = `${id}${ext || ".tsv"}`;
  const rel = `${input.userId}/${project.id}/in/${stored}`;
  // Content-addressed idempotency: re-uploading the same bytes into the same
  // project must not create a duplicate list entry (the row id is a generated
  // cuid, so without this guard every re-upload piled up duplicates).
  const existing = await prisma.projectFile.findFirst({
    where: { projectId: project.id, sha256: digest },
    orderBy: { createdAt: "desc" },
  });
  if (existing) {
    return { file: serializeFile(existing), profile: publicProfile(profile, cleaned) };
  }
  await writeBlob([input.userId, project.id, "in", stored], buf);
  const rec = await prisma.projectFile.create({
    data: {
      projectId: project.id,
      kind,
      name: input.file.name,
      relPath: rel,
      mime: input.file.type || "text/plain",
      size: BigInt(buf.length),
      sha256: digest,
      uploadMethod: "direct",
    },
  });
  return { file: serializeFile(rec), profile: publicProfile(profile, cleaned) };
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
  const ab = await req.arrayBuffer();
  if (ab.byteLength > maxBytes) {
    throw new UploadError(`请求体超过 ${maxBytes} 字节`);
  }
  return Buffer.from(ab);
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
