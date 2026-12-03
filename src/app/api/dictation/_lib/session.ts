/**
 * A08 — 听写会话凭证铸造（短时直连，绝不让音频经过 Next.js）
 *
 * INV-07 §4-1：低成本等价实现是「同一形态：短时 STS 凭证 + 直连」。
 * 本模块只做一件事——签一个 5 分钟内有效的 `wss://` URL，然后把
 * `{provider,url,expires_at}` 交给浏览器；音频字节永远不落到本服务。
 *
 * 两种部署形态（同一 wire 协议 = AWS Transcribe Streaming `AudioEvent` 帧）：
 *  1. `aws`   —— 存在 AWS 凭证时，用 SigV4 presign 生成 AWS Transcribe
 *                `wss://transcribestreaming.<region>.amazonaws.com:8443/stream?…`；
 *  2. `relay` —— 自建转写网关时，用 `BIOMNI_DICTATION_WSS_BASE` 为基址签一个
 *                HMAC 短票（网关侧校验同一密钥后代替客户端连 AWS）。
 *
 * 两种都没有 → 503 `dictation_unconfigured`（fail-closed，绝不返回假地址）。
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import {
  DICTATION_MAX_SESSION_SECONDS,
  DICTATION_PROVIDER,
  type DictationSessionResponse,
} from "./contract";

export class DictationError extends Error {
  constructor(public code: string, public status: number) {
    super(code);
    this.name = "DictationError";
  }
}

export type DictationMintInput = {
  sampleRate: number;
  dictationId: string;
  languages: readonly string[];
};

export type DictationMintOptions = { now?: Date };

/** 会话 TTL：默认 300s（= 单次录音硬上限），环境变量只能收紧不能放宽。 */
export function dictationTtlSeconds(): number {
  const raw = Number(process.env.BIOMNI_DICTATION_TTL_SECONDS ?? "");
  if (!Number.isInteger(raw) || raw <= 0) return DICTATION_MAX_SESSION_SECONDS;
  return Math.min(raw, DICTATION_MAX_SESSION_SECONDS);
}

function rfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac("sha256", key).update(value, "utf8").digest();
}

/** `2026-11-30T12:45:00.000Z` → `20261130T124500Z`（SigV4 的 x-amz-date 形态）。 */
export function amzDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export type AwsPresignInput = {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  sampleRate: number;
  languageCode: string;
  expiresIn: number;
  now: Date;
};

/**
 * 纯函数：SigV4 presign（`UNSIGNED-PAYLOAD`，`host` 为唯一签名头）。
 * 抽成纯函数是为了能用固定凭证 + 固定时钟做字节级回归测试。
 */
export function presignTranscribeStreaming(input: AwsPresignInput): string {
  const host = `transcribestreaming.${input.region}.amazonaws.com:8443`;
  const date = amzDate(input.now);
  const dateStamp = date.slice(0, 8);
  const scope = `${dateStamp}/${input.region}/transcribe/aws4_request`;

  const params: Array<[string, string]> = [
    ["language-code", input.languageCode],
    ["media-encoding", "pcm"],
    ["sample-rate", String(input.sampleRate)],
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${input.accessKeyId}/${scope}`],
    ["X-Amz-Date", date],
    ["X-Amz-Expires", String(input.expiresIn)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  if (input.sessionToken) params.push(["X-Amz-Security-Token", input.sessionToken]);

  const canonicalQuery = params
    .map(([key, value]) => [rfc3986(key), rfc3986(value)] as const)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");

  const canonicalRequest = [
    "GET",
    "/stream",
    canonicalQuery,
    `host:${host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = ["AWS4-HMAC-SHA256", date, scope, sha256Hex(canonicalRequest)].join("\n");
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, dateStamp), input.region), "transcribe"),
    "aws4_request",
  );
  const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");

  return `wss://${host}/stream?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

type RelayInput = {
  base: string;
  secret: string;
  sampleRate: number;
  dictationId: string;
  languages: readonly string[];
  expiresAt: Date;
};

/** 自建网关票据：网关拿到 token 后校验 exp/HMAC，再代表客户端连 AWS。 */
export function signRelayUrl(input: RelayInput): string {
  let base: URL;
  try {
    base = new URL(input.base);
  } catch {
    throw new DictationError("dictation_relay_invalid", 500);
  }
  if (base.protocol !== "wss:") throw new DictationError("dictation_relay_invalid", 500);
  const expires = Math.floor(input.expiresAt.getTime() / 1000);
  const payload = `${input.dictationId}.${expires}.${input.sampleRate}.${input.languages.join(",")}`;
  const token = createHmac("sha256", input.secret).update(payload, "utf8").digest("base64url");
  base.searchParams.set("token", token);
  base.searchParams.set("expires", String(expires));
  base.searchParams.set("sample_rate", String(input.sampleRate));
  base.searchParams.set("dictation_id", input.dictationId);
  base.searchParams.set("languages", input.languages.join(","));
  return base.toString();
}

/**
 * 铸造会话。返回值的类型就是线上契约（`DictationSessionResponse`），
 * 调用方不得自行拼装字段。
 */
export function mintDictationSession(
  input: DictationMintInput,
  options: DictationMintOptions = {},
): DictationSessionResponse {
  const now = options.now ?? new Date();
  const ttl = dictationTtlSeconds();
  const expiresAt = new Date(now.getTime() + ttl * 1000);
  const languageCode = input.languages[0] ?? "en-US";

  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim();
  const region = process.env.BIOMNI_DICTATION_AWS_REGION?.trim() || process.env.AWS_REGION?.trim() || "us-east-1";

  if (accessKeyId && secretAccessKey) {
    return {
      provider: DICTATION_PROVIDER,
      url: presignTranscribeStreaming({
        region,
        accessKeyId,
        secretAccessKey,
        sessionToken: process.env.AWS_SESSION_TOKEN?.trim() || undefined,
        sampleRate: input.sampleRate,
        languageCode,
        expiresIn: ttl,
        now,
      }),
      expires_at: expiresAt.toISOString(),
    };
  }

  const relayBase = process.env.BIOMNI_DICTATION_WSS_BASE?.trim();
  const relaySecret =
    process.env.BIOMNI_DICTATION_RELAY_SECRET?.trim() || process.env.SESSION_SECRET?.trim() || "";
  if (relayBase && relaySecret) {
    return {
      provider: DICTATION_PROVIDER,
      url: signRelayUrl({
        base: relayBase,
        secret: relaySecret,
        sampleRate: input.sampleRate,
        dictationId: input.dictationId,
        languages: input.languages,
        expiresAt,
      }),
      expires_at: expiresAt.toISOString(),
    };
  }

  throw new DictationError("dictation_unconfigured", 503);
}

/** 服务端自己的 dictation_id（客户端未提供时用于日志关联，不参与鉴权）。 */
export function newDictationId(): string {
  return randomUUID();
}
