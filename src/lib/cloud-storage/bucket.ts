/**
 * `POST /list-s3-bucket`（上游 `F8`）—— 唯一一条「先看桶里有什么，再挑着
 * 导入」的端点。
 *
 * 与上游最重要的差异：**强制分页**。上游默认 `max_keys=5e4`，先试 101 条
 * 预览、再整批拉 5 万条对象元数据（INV-03 §4.8）。这里 `max_keys` 被夹在
 * `[1, 1000]`、默认 200，并且总是回 `next_token`（S3 ListObjectsV2 的
 * `ContinuationToken` 原样透传，客户端不需要理解 XML）。
 */
import { readS3CompatConfig, signS3Request } from "@/lib/object-store-s3";

import { classifyCloudLink, DEFAULT_BUCKET_KEYS, MAX_BUCKET_KEYS } from "./types";

export class BucketError extends Error {
  constructor(
    public code: string,
    public status: 400 | 404 | 502,
  ) {
    super(code);
    this.name = "BucketError";
  }
}

export type BucketObject = { key: string; name: string; size: number; url: string };

export type BucketListing = {
  bucket: string;
  prefix: string;
  object_count: number;
  truncated: boolean;
  total_size: number;
  objects: BucketObject[];
  next_token?: string;
};

export type BucketRequest = {
  url: string;
  max_keys?: unknown;
  prefix?: unknown;
  continuation_token?: unknown;
};

/** `max_keys` 的服务端夹取：非数字/越界一律回到默认，绝不透传 5e4。 */
export function clampMaxKeys(raw: unknown): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_BUCKET_KEYS;
  return Math.max(1, Math.min(MAX_BUCKET_KEYS, Math.floor(value)));
}

export type ParsedBucketRequest = {
  bucket: string;
  /** 列桶前缀（以 `/` 结尾），或单对象时为空串。 */
  prefix: string;
  /** 单对象 key；空串表示「列这个桶」。 */
  key: string;
  maxKeys: number;
  continuationToken: string;
};

/**
 * 校验 + 归一，不发任何网络请求。
 *
 * 单独抽出来是为了两件事：路由可以在**读网络之前**把非法输入挡掉（否则
 * 一次 50000 条的列表请求会被打进远端），以及这条校验能被单测覆盖 ——
 * `listBucket` 一到列桶分支就要读写 COS，无法在 CI 里跑。
 */
export function parseBucketRequest(body: Record<string, unknown>): ParsedBucketRequest {
  const raw = typeof body.url === "string" ? body.url.trim() : "";
  if (!raw || raw.length > 2048) throw new BucketError("invalid_bucket_url", 400);
  const kind = classifyCloudLink(raw);
  if (kind === "unknown") throw new BucketError("invalid_bucket_url", 400);
  if (kind === "google_drive" || kind === "dropbox") throw new BucketError("not_a_bucket_url", 400);

  const parsed = parseS3Url(raw);
  if (!parsed) throw new BucketError("invalid_bucket_url", 400);

  const isSingleObject = Boolean(parsed.key) && !parsed.key.endsWith("/");
  const explicitPrefix = typeof body.prefix === "string" ? body.prefix.slice(0, 512) : "";
  const prefix = explicitPrefix || (parsed.key.endsWith("/") ? parsed.key : "");
  return {
    bucket: parsed.bucket,
    prefix,
    key: isSingleObject ? parsed.key : "",
    maxKeys: clampMaxKeys(body.max_keys),
    continuationToken: typeof body.continuation_token === "string" ? body.continuation_token.slice(0, 1024) : "",
  };
}

function parseS3Url(raw: string): { bucket: string; key: string; prefix: string } | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  // `bucket.s3.region.amazonaws.com/key` 与 `s3.region.amazonaws.com/bucket/key`
  // 两种形态都要认：上游也只用 hostname 判定，不区分 virtual-host / path-style。
  // 区域段必须是**可选**的：`bucket.s3.amazonaws.com`（无 region）是合法形态，
  // 早先的正则强制 `[.-]<region>` 会把它判成非法 URL。
  const virtual = host.match(/^([a-z0-9.\-_]+)\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/);
  if (virtual) {
    return { bucket: virtual[1], key: decodeURIComponent(url.pathname.replace(/^\/+/, "")), prefix: "" };
  }
  const pathStyle = host.match(/^s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/);
  if (pathStyle) {
    const [bucket, ...rest] = url.pathname.replace(/^\/+/, "").split("/");
    return { bucket: bucket ?? "", key: rest.join("/"), prefix: "" };
  }
  const cos = host.match(/^([a-z0-9.\-_]+)\.cos\.[a-z0-9-]+\.myqcloud\.com$/);
  if (cos) return { bucket: cos[1], key: decodeURIComponent(url.pathname.replace(/^\/+/, "")), prefix: "" };
  return null;
}

function xmlValue(xml: string, tag: string): string {
  const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return match ? decodeXml(match[1]) : "";
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function objectName(key: string): string {
  const parts = key.split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : key;
}

/**
 * 列桶。三条真实路径：
 *  1. 预签名/直链对象 → 单对象（不需要任何凭据，也不发请求）；
 *  2. 桶 URL + 我们自己的对象存储就是那个桶 → 用同一套 SigV4 列（这是
 *     运维自测和「把平台桶暴露给用户挑」的场景）；
 *  3. 其它桶 → 明确 400，不假装能列。
 */
export async function listBucket(request: BucketRequest): Promise<BucketListing> {
  const parsed = parseBucketRequest(request as Record<string, unknown>);

  // 单对象（预签名或直链）：直接回答，不发网络请求。
  if (parsed.key) {
    return {
      bucket: parsed.bucket,
      prefix: parsed.prefix,
      object_count: 1,
      truncated: false,
      total_size: 0,
      objects: [{ key: parsed.key, name: objectName(parsed.key), size: 0, url: String(request.url) }],
    };
  }

  const listing = await listWithOwnCredentials({
    parsed: { bucket: parsed.bucket, key: parsed.key },
    prefix: parsed.prefix,
    maxKeys: parsed.maxKeys,
    token: parsed.continuationToken,
  });
  if (!listing) throw new BucketError("bucket_listing_unavailable", 400);
  return listing;
}

async function listWithOwnCredentials(input: {
  parsed: { bucket: string; key: string };
  prefix: string;
  maxKeys: number;
  token: string;
}): Promise<BucketListing | null> {
  let config;
  try {
    config = readS3CompatConfig();
  } catch {
    return null;
  }
  if (config.bucket !== input.parsed.bucket) return null;
  const query: Record<string, string> = {
    "list-type": "2",
    "max-keys": String(input.maxKeys),
  };
  if (input.prefix) query.prefix = input.prefix;
  if (input.token) query["continuation-token"] = input.token;
  const signed = signS3Request({
    cfg: config,
    method: "GET",
    objectKey: input.parsed.key,
    expiresSec: 300,
    query,
  });
  const response = await fetch(signed.url, { method: "GET" });
  if (!response.ok) throw new BucketError("bucket_listing_failed", 502);
  const xml = await response.text();
  const contents = xml.match(/<Contents>[\s\S]*?<\/Contents>/g) ?? [];
  if (contents.length > input.maxKeys) {
    // 服务端多给了就截断——分页语义由我们负责，不由远端决定。
    contents.length = input.maxKeys;
  }
  const objects: BucketObject[] = contents.map((block) => {
    const key = xmlValue(block, "Key");
    const size = Number(xmlValue(block, "Size")) || 0;
    return {
      key,
      name: objectName(key),
      size,
      url: `https://${config.endpoint.replace(/^https?:\/\//i, "")}/${input.parsed.bucket}/${key}`,
    };
  });
  const truncated = xmlValue(xml, "IsTruncated") === "true";
  const nextToken = xmlValue(xml, "NextContinuationToken");
  return {
    bucket: input.parsed.bucket,
    prefix: input.prefix,
    object_count: objects.length,
    truncated,
    total_size: objects.reduce((sum, object) => sum + object.size, 0),
    objects,
    ...(truncated && nextToken ? { next_token: nextToken } : {}),
  };
}
