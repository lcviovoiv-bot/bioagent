/**
 * A08 — 听写（dictation）线上契约，严格对齐 INV-07 §1.1
 *
 * 上游事实（chunk `chunks__5624` @22071 / @1074）：
 *  - `POST /v2/dictation/sessions` 请求体**只有** `{ sample_rate, dictation_id }`；
 *  - 响应体 `{ provider: "aws_transcribe", url: "wss://…", expires_at }`；
 *  - 音频**不经过** HTTP 分片上传：本端点只换一次性 WSS 直连凭证。
 *
 * 因此本文件的请求/响应 schema 用来**双向**约束：路由用它解析入参、用它 serialize
 * 出参，测试用它证明"多一个字段就失败"。
 */
import { z } from "zod";

/** AWS Transcribe Streaming 的 provider 字面量（上游 zod 也是字面量，不是枚举）。 */
export const DICTATION_PROVIDER = "aws_transcribe" as const;

/** 单次听写硬上限：5 分钟（上游 `setTimeout(..., 300000)` → `stop("time_limit")`）。 */
export const DICTATION_MAX_SESSION_SECONDS = 300;

/** PCM 帧长：4096 个 Float32 样本（≈85.3ms @48kHz），主线程转 Int16 后上行。 */
export const DICTATION_FRAME_SAMPLES = 4096;

/** 常见浏览器 AudioContext.sampleRate 下界/上界；超出即认为客户端算错了采样率。 */
export const DICTATION_MIN_SAMPLE_RATE = 8000;
export const DICTATION_MAX_SAMPLE_RATE = 192_000;

export const dictationSessionRequest = z
  .object({
    sample_rate: z.number().int().min(DICTATION_MIN_SAMPLE_RATE).max(DICTATION_MAX_SAMPLE_RATE),
    dictation_id: z.string().uuid(),
  })
  .strict();

export const dictationSessionResponse = z
  .object({
    provider: z.literal(DICTATION_PROVIDER),
    url: z
      .string()
      .startsWith("wss://", { message: "dictation session url must be a wss:// endpoint" })
      .max(4096),
    // 不启用 zod 的 datetime 方言细节（v3/v4 命名不同），只要求可被 Date.parse 接受。
    expires_at: z.string().refine((value) => !Number.isNaN(Date.parse(value)), {
      message: "expires_at must be an ISO-8601 timestamp",
    }),
  })
  .strict();

export type DictationSessionRequest = z.infer<typeof dictationSessionRequest>;
export type DictationSessionResponse = z.infer<typeof dictationSessionResponse>;

/** `GET/PUT /api/dictation/languages` 同构契约（上游 §1.1f）。 */
export const dictationLanguagesResponse = z
  .object({
    available: z.array(z.string().min(2).max(16)).min(1),
    single_only: z.array(z.string().min(2).max(16)),
    max_languages: z.number().int().positive(),
    languages: z.array(z.string().min(2).max(16)).min(1),
    chosen: z.boolean(),
  })
  .strict();

export const dictationLanguagesRequest = z
  .object({ languages: z.array(z.string().min(2).max(16)).min(1).max(8) })
  .strict();

export type DictationLanguagesResponse = z.infer<typeof dictationLanguagesResponse>;

/**
 * 可选语言目录（AWS Transcribe Streaming 语言代码）。
 * `single_only` 语义沿用上游：这些语言的流式模型不支持多语种自动识别，
 * 因此选中时必须**单独使用**，UI 要隐藏其他勾选项。
 */
export const DICTATION_LANGUAGE_CATALOG = {
  available: [
    "zh-CN",
    "en-US",
    "en-GB",
    "ja-JP",
    "ko-KR",
    "de-DE",
    "fr-FR",
    "es-ES",
    "it-IT",
    "pt-BR",
    "ru-RU",
    "ar-SA",
    "hi-IN",
    "th-TH",
    "vi-VN",
    "id-ID",
    "tr-TR",
    "nl-NL",
    "pl-PL",
    "sv-SE",
  ],
  singleOnly: ["ar-SA", "hi-IN", "th-TH", "vi-VN", "id-ID", "tr-TR"],
  maxLanguages: 3,
} as const;

export const DICTATION_DEFAULT_LANGUAGES = ["zh-CN", "en-US"] as const;

/** 把任意输入收敛为合法的语言选择；非法项丢弃而不是整体失败（UI 侧偏好可能过期）。 */
export function normalizeLanguages(requested: readonly string[]): string[] {
  const allowed = new Set<string>(DICTATION_LANGUAGE_CATALOG.available);
  const seen = new Set<string>();
  const picked: string[] = [];
  for (const language of requested) {
    if (!allowed.has(language) || seen.has(language)) continue;
    seen.add(language);
    picked.push(language);
    if (picked.length >= DICTATION_LANGUAGE_CATALOG.maxLanguages) break;
  }
  const singleOnly = DICTATION_LANGUAGE_CATALOG.singleOnly as readonly string[];
  const single = picked.find((language) => singleOnly.includes(language));
  if (single) return [single];
  return picked.length > 0 ? picked : [...DICTATION_DEFAULT_LANGUAGES];
}
