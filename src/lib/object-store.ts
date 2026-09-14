import { createHmac, timingSafeEqual } from "crypto";
import { createWriteStream } from "fs";
import { mkdir, rename, stat, writeFile } from "fs/promises";
import { dirname, join, resolve } from "path";
import { pipeline } from "stream/promises";
import { Readable } from "stream";

export type ObjectStoreMode = "local" | "s3";

export function objectStoreMode(): ObjectStoreMode {
  const m = (process.env.OBJECT_STORE || "local").toLowerCase();
  return m === "s3" ? "s3" : "local";
}

export function objectStoreRoot() {
  return resolve(process.cwd(), "blobs", "object-store");
}

export function uploadSecret() {
  return (
    process.env.OBJECT_STORE_UPLOAD_SECRET ||
    process.env.LLM_API_KEY ||
    process.env.DEEPSEEK_API_KEY ||
    "biogenius-dev-upload-secret"
  );
}

export function publicApiBase(req?: Request) {
  if (process.env.BIOGENIUS_PUBLIC_URL) return process.env.BIOGENIUS_PUBLIC_URL.replace(/\/$/, "");
  if (req) {
    const url = new URL(req.url);
    return `${url.protocol}//${url.host}`;
  }
  return "http://127.0.0.1:43127";
}

export function buildObjectKey(userId: string, projectId: string, datasetId: string, filename: string) {
  const safe = filename.replace(/[^a-zA-Z0-9._-]+/g, "_") || "object.bin";
  return `${userId}/${projectId}/${datasetId}/${safe}`;
}

export function objectUri(objectKey: string) {
  if (objectStoreMode() === "s3") {
    const bucket = process.env.S3_BUCKET || "biogenius";
    return `s3://${bucket}/${objectKey}`;
  }
  return `bgostore://${objectKey}`;
}

export function signUploadToken(input: {
  userId: string;
  objectKey: string;
  datasetId: string;
  expiresAt: number;
}) {
  const payload = `${input.userId}|${input.objectKey}|${input.datasetId}|${input.expiresAt}`;
  const sig = createHmac("sha256", uploadSecret()).update(payload).digest("hex");
  return Buffer.from(`${payload}|${sig}`).toString("base64url");
}

export function verifyUploadToken(token: string): {
  userId: string;
  objectKey: string;
  datasetId: string;
  expiresAt: number;
} | null {
  try {
    const raw = Buffer.from(token, "base64url").toString("utf8");
    const parts = raw.split("|");
    if (parts.length !== 5) return null;
    const [userId, objectKey, datasetId, expStr, sig] = parts;
    const expiresAt = Number(expStr);
    if (!userId || !objectKey || !datasetId || !Number.isFinite(expiresAt)) return null;
    if (Date.now() > expiresAt) return null;
    const payload = `${userId}|${objectKey}|${datasetId}|${expiresAt}`;
    const expected = createHmac("sha256", uploadSecret()).update(payload).digest("hex");
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return { userId, objectKey, datasetId, expiresAt };
  } catch {
    return null;
  }
}

export async function createPresignedUpload(input: {
  req?: Request;
  userId: string;
  projectId: string;
  datasetId: string;
  filename: string;
  sizeBytes: number;
  sha256?: string;
}) {
  const objectKey = buildObjectKey(input.userId, input.projectId, input.datasetId, input.filename);
  const uri = objectUri(objectKey);
  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  const token = signUploadToken({
    userId: input.userId,
    objectKey,
    datasetId: input.datasetId,
    expiresAt,
  });

  if (objectStoreMode() === "s3") {
    // Production: wire AWS/OSS SDK here. Keep contract identical for CLI.
    if (!process.env.S3_BUCKET || !process.env.S3_ACCESS_KEY_ID) {
      throw new Error("OBJECT_STORE=s3 需要配置 S3_BUCKET / S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY");
    }
    throw new Error("S3 预签名尚未在本环境启用；请用 OBJECT_STORE=local 或登记 HPC 路径");
  }

  const base = publicApiBase(input.req);
  return {
    mode: "local" as const,
    objectKey,
    uri,
    expiresAt,
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Upload-Token": token,
    },
    uploadUrl: `${base}/api/object-store/put?key=${encodeURIComponent(objectKey)}&token=${encodeURIComponent(token)}`,
    partSizeBytes: Number(process.env.OBJECT_STORE_PART_SIZE || 32 * 1024 * 1024),
    sizeBytes: input.sizeBytes,
    sha256: input.sha256 || "",
  };
}

export async function putLocalObject(objectKey: string, body: ReadableStream | Buffer, append = false) {
  if (objectKey.includes("..") || objectKey.startsWith("/")) throw new Error("invalid object key");
  const full = join(objectStoreRoot(), objectKey);
  await mkdir(dirname(full), { recursive: true });
  if (Buffer.isBuffer(body)) {
    if (append) {
      const { appendFile } = await import("fs/promises");
      await appendFile(full, body);
    } else {
      await writeFile(full, body);
    }
    return (await stat(full)).size;
  }
  const tmp = `${full}.part`;
  const nodeReadable = Readable.fromWeb(body as import("stream/web").ReadableStream);
  const out = createWriteStream(tmp, { flags: append ? "a" : "w" });
  await pipeline(nodeReadable, out);
  if (!append) await rename(tmp, full);
  else {
    // append mode wrote to .part incorrectly if flags=a on new file; simplify: always write final path
    await rename(tmp, full).catch(async () => {
      const { readFile, appendFile, unlink } = await import("fs/promises");
      const buf = await readFile(tmp);
      await appendFile(full, buf);
      await unlink(tmp).catch(() => undefined);
    });
  }
  return (await stat(full)).size;
}

/** Stream request body directly to object path (overwrite). */
export async function streamPutLocalObject(objectKey: string, body: ReadableStream) {
  if (objectKey.includes("..") || objectKey.startsWith("/")) throw new Error("invalid object key");
  const full = join(objectStoreRoot(), objectKey);
  await mkdir(dirname(full), { recursive: true });
  const tmp = `${full}.uploading`;
  const nodeReadable = Readable.fromWeb(body as import("stream/web").ReadableStream);
  const out = createWriteStream(tmp);
  await pipeline(nodeReadable, out);
  await rename(tmp, full);
  return (await stat(full)).size;
}
