/**
 * 文件预览句柄（预签名 URL 换发 + 13 分钟缓存）。
 *
 * 上游语义（INV-01 §2.2，`chunks__3191` 模块 75763）：
 *
 *   fetch(`.../v2/files/${id}/preview`, {credentials:"include"})
 *     → json.download_url
 *     → cache.set(key, { url, expiresAt: now + 78e4 })   // 780,000ms ≈ 13min
 *
 * 三个细节必须一致，否则会拿到已经过期的 URL：
 *   1. TTL 是 **780,000ms**，不是典型 S3 的 1 小时 —— 前端自己压短；
 *   2. 缓存按文件 id 分键，命中且未过期就不重复换发；
 *   3. 快过期时**提前**换发（skew），避免「读的瞬间刚好过期」的竞态。
 *
 * 我方存储是本地 blob（不是 S3），所以 `download_url` 是同源的
 * `/api/files/<relPath>`，由 `src/app/api/files/[...path]/route.ts` 带 cookie
 * 鉴权后读字节。语义一致：短 TTL、可重新换发、不把长期凭据交给前端。
 */

import type { MolecularFormat } from "./mol-format";

/** 预览 URL 有效期：780,000ms（上游 `78e4`）。 */
export const PREVIEW_URL_TTL_MS = 780_000;

/** 提前换发窗口：剩余有效期不足这个值时视为已过期（默认 15s）。 */
export const PREVIEW_URL_REFRESH_SKEW_MS = 15_000;

export type PreviewPayload = {
  download_url: string;
  expiresAt: number;
  /** 分子文件才有；非分子文件为 null（与 `mol-format.ts` 的判定同源）。 */
  format?: MolecularFormat | null;
};

/** 路由返回体：严格 `{ download_url, expiresAt }`（`format` 是附加字段，可忽略）。 */
export function buildPreviewPayload(
  downloadUrl: string,
  options: { now?: number; format?: MolecularFormat | null; ttlMs?: number } = {},
): PreviewPayload {
  const now = options.now ?? Date.now();
  const ttlMs = options.ttlMs ?? PREVIEW_URL_TTL_MS;
  const payload: PreviewPayload = { download_url: downloadUrl, expiresAt: now + ttlMs };
  if (options.format !== undefined) payload.format = options.format;
  return payload;
}

/**
 * 由 `relPath` 的分段拼出同源下载地址。
 *
 * 分段要逐段 `encodeURIComponent`：文件名里可能有空格、`#`、`%`，
 * 整串编码会把路径分隔符也编掉。
 */
export function downloadUrlForSegments(segments: readonly string[]): string {
  return "/api/files/" + segments.map((segment) => encodeURIComponent(segment)).join("/");
}

export type PreviewUrlEntry = { url: string; expiresAt: number };

/** 未过期（含 skew 余量）返回 true。 */
export function previewUrlIsFresh(
  entry: PreviewUrlEntry | undefined,
  now: number,
  skewMs: number = PREVIEW_URL_REFRESH_SKEW_MS,
): entry is PreviewUrlEntry {
  if (!entry) return false;
  return entry.expiresAt - skewMs > now;
}

/**
 * 前端 13 分钟缓存。按文件 id 分键，并发请求同一文件只换发一次。
 *
 * 页面里用法：
 *
 *   const url = await previewCache.resolve(file.id, () =>
 *     fetch(`/api/files/${file.id}/preview`, { credentials: "include" }).then((r) => r.json()));
 */
export class PreviewUrlCache {
  private readonly entries = new Map<string, PreviewUrlEntry>();
  private readonly inflight = new Map<string, Promise<string>>();
  private readonly now: () => number;
  private readonly skewMs: number;

  constructor(options: { now?: () => number; skewMs?: number } = {}) {
    this.now = options.now ?? (() => Date.now());
    this.skewMs = options.skewMs ?? PREVIEW_URL_REFRESH_SKEW_MS;
  }

  peek(fileId: string): string | null {
    const entry = this.entries.get(fileId);
    return previewUrlIsFresh(entry, this.now(), this.skewMs) ? entry.url : null;
  }

  set(fileId: string, payload: PreviewPayload): void {
    this.entries.set(fileId, { url: payload.download_url, expiresAt: payload.expiresAt });
  }

  clear(fileId?: string): void {
    if (fileId === undefined) this.entries.clear();
    else this.entries.delete(fileId);
  }

  async resolve(fileId: string, fetcher: () => Promise<PreviewPayload>): Promise<string> {
    const cached = this.peek(fileId);
    if (cached) return cached;

    const running = this.inflight.get(fileId);
    if (running) return running;

    const task = (async () => {
      try {
        const payload = await fetcher();
        if (!payload || typeof payload.download_url !== "string" || !payload.download_url) {
          throw new Error("preview_url_missing");
        }
        this.set(fileId, payload);
        return payload.download_url;
      } finally {
        this.inflight.delete(fileId);
      }
    })();

    this.inflight.set(fileId, task);
    return task;
  }
}
