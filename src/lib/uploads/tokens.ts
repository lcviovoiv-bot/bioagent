/**
 * 分片 PUT 的受签令牌。
 *
 * 上游 `upload/batch` 下发的是 S3 预签名 URL：带过期时间、不需要 Cookie。
 * 本仓的存储是平台托管（`local` / `cos` / `s3` 由 `object-store` 抽象决定），
 * 所以这里用同构的「自带过期 + HMAC 签名」令牌替代：URL 里只有 `token`，
 * 服务端验签后才落盘。这样客户端那条「预签名过期 → 重新取一次 part_url」
 * 的路径在本地存储上也是真的（410 → 重取），而不是死代码。
 *
 * 令牌不携带 part 内容，只绑定 (userId, uploadId, partNumber, expiresAt)：
 * 换一个分片号就验不过，因此不能拿第 0 片的 URL 去覆盖第 5 片。
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { uploadSecret } from "@/lib/object-store";

/** 预签名有效期：1 小时。超过就重签，与上游 S3 短时效一致。 */
export const PART_TOKEN_TTL_MS = 60 * 60 * 1000;

export type PartTokenPayload = {
  userId: string;
  uploadId: string;
  partNumber: number;
  expiresAt: number;
};

/** `|` 是分隔符，因此各段不允许出现它（id 由本仓生成，天然不含）。 */
function payloadOf(input: PartTokenPayload): string {
  return `${input.userId}|${input.uploadId}|${input.partNumber}|${input.expiresAt}`;
}

export function signPartToken(input: PartTokenPayload): string {
  const payload = payloadOf(input);
  const sig = createHmac("sha256", uploadSecret()).update(payload).digest("hex");
  return Buffer.from(`${payload}|${sig}`).toString("base64url");
}

/**
 * 验签 + 验过期。过期单独返回 `expired`：路由要回 410 而不是 403，
 * 客户端据此重新取 `part_url`（403 会被当成永久失败，重试无意义）。
 */
export function verifyPartToken(token: string, now = Date.now()): PartTokenPayload | "expired" | null {
  try {
    const raw = Buffer.from(token, "base64url").toString("utf8");
    const parts = raw.split("|");
    if (parts.length !== 5) return null;
    const [userId, uploadId, partStr, expStr, sig] = parts;
    const partNumber = Number(partStr);
    const expiresAt = Number(expStr);
    if (!userId || !uploadId || !Number.isInteger(partNumber) || partNumber < 0 || !Number.isFinite(expiresAt)) return null;
    const expected = createHmac("sha256", uploadSecret()).update(`${userId}|${uploadId}|${partNumber}|${expiresAt}`).digest("hex");
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    // 长度先比，避免 timingSafeEqual 抛错泄露「长度不符」这一位信息。
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    if (now > expiresAt) return "expired";
    return { userId, uploadId, partNumber, expiresAt };
  } catch {
    return null;
  }
}

/** 把令牌拼成绝对或相对 URL。相对 URL 让同源 fetch 自动带 Cookie，跨域也可用。 */
export function partUrl(token: string): string {
  return `/api/files/multipart/part?token=${encodeURIComponent(token)}`;
}
