import { createHash, createHmac } from "crypto";

export type S3CompatVendor = "s3" | "cos" | "oss";

export type S3CompatConfig = {
  vendor: S3CompatVendor;
  bucket: string;
  accessKey: string;
  secretKey: string;
  region: string;
  endpoint: string;
  pathStyle: boolean;
};

export function hmacSha256(key: string | Buffer, data: string) {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

export function sha256Hex(data: string | Buffer) {
  return createHash("sha256").update(data).digest("hex");
}

export function awsSigningKey(secret: string, dateStamp: string, region: string, service = "s3") {
  const kDate = hmacSha256(`AWS4${secret}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, "aws4_request");
}

export function objectStoreVendor(): "local" | S3CompatVendor {
  const m = (process.env.OBJECT_STORE || "local").toLowerCase();
  if (m === "s3" || m === "cos" || m === "oss") return m;
  return "local";
}

function stripScheme(endpoint: string) {
  return endpoint.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

export function readS3CompatConfig(): S3CompatConfig {
  const vendor = objectStoreVendor();
  if (vendor === "local") {
    throw new Error("OBJECT_STORE=local 不是 S3 兼容后端");
  }
  const region =
    (vendor === "cos" ? process.env.COS_REGION : vendor === "oss" ? process.env.OSS_REGION : process.env.S3_REGION) ||
    process.env.S3_REGION ||
    (vendor === "cos" ? "ap-guangzhou" : vendor === "oss" ? "oss-cn-hangzhou" : "auto");
  const bucket =
    (vendor === "cos" ? process.env.COS_BUCKET : vendor === "oss" ? process.env.OSS_BUCKET : process.env.S3_BUCKET) ||
    process.env.S3_BUCKET ||
    "";
  const accessKey =
    (vendor === "cos"
      ? process.env.COS_SECRET_ID
      : vendor === "oss"
        ? process.env.OSS_ACCESS_KEY_ID
        : process.env.S3_ACCESS_KEY_ID) ||
    process.env.S3_ACCESS_KEY_ID ||
    "";
  const secretKey =
    (vendor === "cos"
      ? process.env.COS_SECRET_KEY
      : vendor === "oss"
        ? process.env.OSS_ACCESS_KEY_SECRET
        : process.env.S3_SECRET_ACCESS_KEY) ||
    process.env.S3_SECRET_ACCESS_KEY ||
    "";
  if (!bucket || !accessKey || !secretKey) {
    throw new Error(
      `OBJECT_STORE=${vendor} 需要配置存储桶与密钥（COS_/OSS_/S3_）。不会回落到 blobs/object-store/ 假装已接生产存储。`,
    );
  }
  let endpoint =
    (vendor === "cos" ? process.env.COS_ENDPOINT : vendor === "oss" ? process.env.OSS_ENDPOINT : process.env.S3_ENDPOINT) ||
    process.env.S3_ENDPOINT ||
    "";
  if (!endpoint) {
    if (vendor === "cos") endpoint = `https://${bucket}.cos.${region}.myqcloud.com`;
    else if (vendor === "oss") {
      const ossRegion = region.startsWith("oss-") ? region : `oss-${region}`;
      endpoint = `https://${bucket}.${ossRegion}.aliyuncs.com`;
    } else {
      endpoint = region === "auto" ? `https://${bucket}.s3.amazonaws.com` : `https://${bucket}.s3.${region}.amazonaws.com`;
    }
  }
  if (!/^https?:\/\//i.test(endpoint)) endpoint = `https://${endpoint}`;
  const pathStyle = process.env.S3_FORCE_PATH_STYLE === "1" || /localhost|127\.0\.0\.1/.test(endpoint);
  return { vendor, bucket, accessKey, secretKey, region, endpoint, pathStyle };
}

export function objectHost(cfg: S3CompatConfig) {
  const host = stripScheme(cfg.endpoint);
  if (cfg.pathStyle) return host;
  if (host.startsWith(`${cfg.bucket}.`)) return host;
  return `${cfg.bucket}.${host}`;
}

export function objectCanonicalUri(cfg: S3CompatConfig, objectKey: string) {
  const encoded = objectKey
    .split("/")
    .map((p) => encodeURIComponent(p).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join("/");
  if (cfg.pathStyle) return `/${cfg.bucket}/${encoded}`;
  return `/${encoded}`;
}

export function publicObjectUrl(cfg: S3CompatConfig, objectKey: string) {
  const host = objectHost(cfg);
  const uri = objectCanonicalUri(cfg, objectKey);
  const scheme = cfg.endpoint.startsWith("http://") ? "http" : "https";
  return `${scheme}://${host}${uri}`;
}

export function objectUriForKey(cfg: S3CompatConfig, objectKey: string) {
  if (cfg.vendor === "cos") return `cos://${cfg.bucket}/${objectKey}`;
  if (cfg.vendor === "oss") return `oss://${cfg.bucket}/${objectKey}`;
  return `s3://${cfg.bucket}/${objectKey}`;
}

export function signS3Request(input: {
  cfg: S3CompatConfig;
  method: string;
  objectKey: string;
  now?: Date;
  expiresSec?: number;
  payloadHash?: string;
  extraHeaders?: Record<string, string>;
  query?: Record<string, string>;
}): { url: string; headers: Record<string, string>; amzDate: string } {
  const now = input.now ?? new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = input.payloadHash || "UNSIGNED-PAYLOAD";
  const host = objectHost(input.cfg);
  const credentialScope = `${dateStamp}/${input.cfg.region}/s3/aws4_request`;
  const expiresSec = input.expiresSec ?? 12 * 60 * 60;
  const signedHeaders = "host";
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${input.cfg.accessKey}/${credentialScope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expiresSec),
    "X-Amz-SignedHeaders": signedHeaders,
    ...(input.query || {}),
  };
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k])}`)
    .join("&");
  const canonicalHeaders = `host:${host}\n`;
  const canonicalUri = objectCanonicalUri(input.cfg, input.objectKey);
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, credentialScope, sha256Hex(canonicalRequest)].join("\n");
  const signingKey = awsSigningKey(input.cfg.secretKey, dateStamp, input.cfg.region);
  const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");
  const scheme = input.cfg.endpoint.startsWith("http://") ? "http" : "https";
  const url = `${scheme}://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  return {
    url,
    headers: { host, ...(input.extraHeaders || {}) },
    amzDate,
  };
}

export async function s3PutObject(cfg: S3CompatConfig, objectKey: string, body: Buffer) {
  const signed = signS3Request({
    cfg,
    method: "PUT",
    objectKey,
    extraHeaders: { "content-type": "application/octet-stream" },
  });
  const res = await fetch(signed.url, {
    method: "PUT",
    headers: { "content-type": "application/octet-stream" },
    body: new Uint8Array(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`对象存储 PUT 失败 ${res.status} ${text.slice(0, 200)}`);
  }
}

export async function s3GetObject(cfg: S3CompatConfig, objectKey: string): Promise<Buffer> {
  const signed = signS3Request({ cfg, method: "GET", objectKey });
  const res = await fetch(signed.url, { method: "GET" });
  if (!res.ok) {
    throw new Error(`对象存储 GET 失败 ${res.status}`);
  }
  return Buffer.from(await res.arrayBuffer());
}
