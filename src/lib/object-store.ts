import { createHmac, timingSafeEqual } from "crypto";
import { createWriteStream } from "fs";
import { mkdir, rename, stat, writeFile } from "fs/promises";
import { dirname } from "path";
import { pipeline } from "stream/promises";
import { Readable } from "stream";
import {
  objectStoreVendor,
  objectUriForKey,
  publicObjectUrl,
  readS3CompatConfig,
  s3GetObject,
  s3PutObject,
  signS3Request,
} from "@/lib/object-store-s3";
import { readBytes, refFor, resolveDataPath, rootPath } from "@/lib/data-service/io";

export type ObjectStoreMode = "local" | "s3" | "cos" | "oss";

export function objectStoreMode(): ObjectStoreMode {
  return objectStoreVendor();
}

export function objectStoreRoot() {
  return rootPath("object-store");
}

/**
 * The object store is one of the four `data://` roots, so a key is addressed as
 * `data://object-store/<key>` and validated by the shared containment rule —
 * absolute paths, drive letters and `..` segments are refused before any file
 * is opened.
 */
function objectAbsPath(objectKey: string): string {
  return resolveDataPath(refFor("object-store", objectKey)).abs;
}

export function uploadSecret() {
  const secret = (process.env.OBJECT_STORE_UPLOAD_SECRET || "").trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === "test" || process.env.BIOGENIUS_TEST_MODE === "1") {
    return "biogenius-test-upload-secret";
  }
  throw new Error("OBJECT_STORE_UPLOAD_SECRET is required outside test mode");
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
  const mode = objectStoreMode();
  if (mode === "local") return `bgostore://${objectKey}`;
  return objectUriForKey(readS3CompatConfig(), objectKey);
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
  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  const token = signUploadToken({
    userId: input.userId,
    objectKey,
    datasetId: input.datasetId,
    expiresAt,
  });
  const mode = objectStoreMode();
  if (mode !== "local") {
    const cfg = readS3CompatConfig();
    const signed = signS3Request({
      cfg,
      method: "PUT",
      objectKey,
      expiresSec: 12 * 60 * 60,
    });
    return {
      mode,
      objectKey,
      uri: objectUriForKey(cfg, objectKey),
      expiresAt,
      headers: {
        "Content-Type": "application/octet-stream",
      },
      uploadUrl: signed.url,
      partSizeBytes: Number(process.env.OBJECT_STORE_PART_SIZE || 32 * 1024 * 1024),
      sizeBytes: input.sizeBytes,
      sha256: input.sha256 || "",
      publicUrl: publicObjectUrl(cfg, objectKey),
    };
  }

  const base = publicApiBase(input.req);
  return {
    mode: "local" as const,
    objectKey,
    uri: objectUri(objectKey),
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
  const full = objectAbsPath(objectKey);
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
  const full = objectAbsPath(objectKey);
  await mkdir(dirname(full), { recursive: true });
  const tmp = `${full}.uploading`;
  const nodeReadable = Readable.fromWeb(body as import("stream/web").ReadableStream);
  const out = createWriteStream(tmp);
  await pipeline(nodeReadable, out);
  await rename(tmp, full);
  return (await stat(full)).size;
}

export async function putObjectBytes(objectKey: string, body: Buffer) {
  const mode = objectStoreMode();
  if (mode === "local") return putLocalObject(objectKey, body);
  await s3PutObject(readS3CompatConfig(), objectKey, body);
  return body.length;
}

function parseObjectUri(uri: string): { scheme: string; bucket?: string; key: string; absPath?: string } | null {
  const m = uri.match(/^(bgostore|s3|cos|oss):\/\/(.+)$/i);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  const rest = m[2];
  if (scheme === "bgostore") return { scheme, key: rest.replace(/^\/+/, "") };
  const slash = rest.indexOf("/");
  if (slash < 0) return { scheme, bucket: rest, key: "" };
  return { scheme, bucket: rest.slice(0, slash), key: rest.slice(slash + 1) };
}

/** Read object bytes from the configured object store only. */
export async function readObjectBytes(uriOrKey: string): Promise<Buffer> {
  const { readFile } = await import("fs/promises");
  if (!uriOrKey.includes("://")) {
    return readBytes(refFor("object-store", uriOrKey));
  }
  const parsed = parseObjectUri(uriOrKey);
  if (!parsed) throw new Error(`unsupported object uri: ${uriOrKey}`);
  if (parsed.scheme === "bgostore") {
    return readBytes(refFor("object-store", parsed.key));
  }
  if (parsed.absPath) {
    return readFile(parsed.absPath);
  }
  const cfg = readS3CompatConfig();
  if (parsed.bucket && parsed.bucket !== cfg.bucket) {
    throw new Error(`对象存储桶不匹配：${parsed.bucket} ≠ ${cfg.bucket}`);
  }
  return s3GetObject(cfg, parsed.key);
}

export async function stageObjectToFile(uriOrKey: string, destPath: string) {
  const buf = await readObjectBytes(uriOrKey);
  await mkdir(dirname(destPath), { recursive: true });
  await writeFile(destPath, buf);
  return buf.length;
}
