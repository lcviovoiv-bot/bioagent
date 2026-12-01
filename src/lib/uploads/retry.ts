/**
 * 分片上传的重试判定 —— 1:1 对齐 `INV-03` §E1-5（chunk `9273` @21002/@21921）。
 *
 * 上游的判定是「白名单 + 状态码」两条并列条件，不是「网络错误就重试」：
 * S3 在 `InvalidPart` / `NoSuchUpload` / 校验失败这类错误上重试**永远**不会
 * 成功，只会把 4 次退避（1s+2s+4s = 7s）白白烧掉；反过来 `SlowDown`
 * （S3 限流）和 `RequestTimeout` 几乎都是瞬时的，不重试就等于把偶发失败
 * 上报给用户。
 *
 * 这套规则对本地存储同样成立：本地通道的失败码是 `ENOSPC`/`EACCES`
 * （不在白名单 → 不重试，因为重试也不会多出磁盘）与 5xx（在状态码分支
 * → 重试）。
 */

/** 最多尝试 4 次（首发 + 3 次重试）。上游 `e<4`。 */
export const MAX_UPLOAD_ATTEMPTS = 4;

/** 并发分片数。上游外层步长 5、内层 `Math.min(5, 剩余)`。 */
export const PART_CONCURRENCY = 5;

/** 1s / 2s / 4s。 */
export function retryDelayMs(attempt: number): number {
  return 1000 * 2 ** Math.max(0, attempt - 1);
}

/**
 * 可重试的 S3 错误码。
 *
 * `ExpiredToken` / `TokenRefreshRequired` / `RequestExpired` 属于「签名过期」，
 * 但它们在重试时会由调用方重新签名（见 `transfer.ts` 的 `resign`），所以
 * 归入可重试；`InvalidPart` / `NoSuchUpload` / `EntityTooSmall` 一律不可重试。
 */
export const RETRYABLE_S3_CODES = new Set([
  "RequestTimeout",
  "IncompleteBody",
  "ExpiredToken",
  "TokenRefreshRequired",
  "RequestExpired",
  "SlowDown",
  "InternalError",
  "ServiceUnavailable",
]);

export type UploadFailure = {
  /** HTTP 状态码；纯网络失败（fetch reject）没有状态码。 */
  status?: number;
  /** S3 `<Code>` 或本仓错误码。 */
  code?: string;
};

function isUploadFailure(value: unknown): value is UploadFailure {
  return typeof value === "object" && value !== null;
}

/**
 * 判定一次失败是否值得重试。
 *
 * 顺序刻意是「先看错误码白名单，再看状态码」：一个 `SlowDown` 常常带 503，
 * 而一个 `InvalidPart` 也可能带 500（S3 偶发把它包成 500），只有先看码
 * 才能把后者挡在重试之外。
 */
export function isRetryableUploadFailure(error: unknown): boolean {
  if (!isUploadFailure(error)) return false;
  const { status, code } = error;
  if (code && RETRYABLE_S3_CODES.has(code)) return true;
  // 明确不可重试的错误码优先于状态码。
  if (code && /^(InvalidPart|NoSuchUpload|EntityTooSmall|AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch)$/.test(code)) {
    return false;
  }
  // 无状态码 = 网络层失败（断网、DNS、连接被重置）。
  if (status === undefined || status === null) return true;
  if (status === 408 || status === 429) return true;
  if (status >= 500) return true;
  // S3 偶发把可重试错误包成 400 且不给 `<Code>`；有 Code 的 400 是确定性的。
  if (status === 400 && !code) return true;
  return false;
}

/** 预签名过期（本地通道是 410，S3 是 403 + `RequestExpired`）：值得重签一次。 */
export function isExpiredSignature(error: unknown): boolean {
  if (!isUploadFailure(error)) return false;
  if (error.status === 410) return true;
  if (error.code && /^(ExpiredToken|TokenRefreshRequired|RequestExpired|SignatureDoesNotMatch)$/.test(error.code)) return true;
  return error.status === 403;
}
