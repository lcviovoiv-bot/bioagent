/**
 * 预览句柄契约（INV-01 D-6 / D-7）：`{ download_url, expiresAt }`、TTL 780,000ms。
 *
 * 上游 `chunks__3191` 模块 75763 的三条硬语义在这里逐条钉住：
 *   1. TTL 是 13 分钟（780,000ms），不是 S3 的 1 小时；
 *   2. 按文件 id 分键缓存，未过期不重复换发；
 *   3. 快过期前提前换发，且并发请求同一文件只打一次接口。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PREVIEW_URL_REFRESH_SKEW_MS,
  PREVIEW_URL_TTL_MS,
  PreviewUrlCache,
  buildPreviewPayload,
  downloadUrlForSegments,
  previewUrlIsFresh,
} from "../src/lib/chem/preview-url";

describe("preview payload", () => {
  it("uses the 13-minute TTL from the commercial build (`78e4`)", () => {
    assert.equal(PREVIEW_URL_TTL_MS, 780_000);
    assert.equal(PREVIEW_URL_TTL_MS / 60_000, 13);
  });

  it("returns exactly `{ download_url, expiresAt }` plus an optional format", () => {
    const payload = buildPreviewPayload("/api/files/u1/p1/out/a.mol", { now: 1_000, format: "mol" });
    assert.deepEqual(Object.keys(payload).sort(), ["download_url", "expiresAt", "format"]);
    assert.equal(payload.download_url, "/api/files/u1/p1/out/a.mol");
    assert.equal(payload.expiresAt, 1_000 + PREVIEW_URL_TTL_MS);
    assert.equal(payload.format, "mol");

    const minimal = buildPreviewPayload("/api/files/u1/p1/out/a.csv", { now: 5 });
    assert.deepEqual(Object.keys(minimal).sort(), ["download_url", "expiresAt"]);
    assert.equal(minimal.expiresAt, 5 + PREVIEW_URL_TTL_MS);
  });

  it("allows a shorter TTL but defaults to the aligned one", () => {
    assert.equal(buildPreviewPayload("/x", { now: 0, ttlMs: 1_000 }).expiresAt, 1_000);
  });

  it("encodes each path segment without eating the separators", () => {
    assert.equal(
      downloadUrlForSegments(["u-1", "p 1", "out", "a#b%.mol"]),
      "/api/files/u-1/p%201/out/a%23b%25.mol",
    );
  });
});

describe("freshness with refresh skew", () => {
  it("treats the last 15s of validity as already stale", () => {
    assert.equal(PREVIEW_URL_REFRESH_SKEW_MS, 15_000);
    const entry = { url: "/x", expiresAt: 780_000 };
    assert.equal(previewUrlIsFresh(entry, 0), true);
    assert.equal(previewUrlIsFresh(entry, 764_999), true);
    assert.equal(previewUrlIsFresh(entry, 765_000), false);
    assert.equal(previewUrlIsFresh(undefined, 0), false);
  });
});

describe("PreviewUrlCache", () => {
  function clocked(start = 0) {
    let now = start;
    return { now: () => now, advance: (ms: number) => (now += ms) };
  }

  it("reuses a fresh URL and re-issues once it is close to expiry", async () => {
    const clock = clocked();
    const cache = new PreviewUrlCache({ now: clock.now });
    let calls = 0;
    const fetchOnce = async () => {
      calls += 1;
      return buildPreviewPayload(`/api/files/u1/p1/out/f.mol?v=${calls}`, { now: clock.now() });
    };

    assert.equal(await cache.resolve("f1", fetchOnce), "/api/files/u1/p1/out/f.mol?v=1");
    assert.equal(await cache.resolve("f1", fetchOnce), "/api/files/u1/p1/out/f.mol?v=1");
    assert.equal(calls, 1);

    clock.advance(PREVIEW_URL_TTL_MS - PREVIEW_URL_REFRESH_SKEW_MS); // 已进 skew 窗口
    assert.equal(await cache.resolve("f1", fetchOnce), "/api/files/u1/p1/out/f.mol?v=2");
    assert.equal(calls, 2);
    assert.equal(cache.peek("f1"), "/api/files/u1/p1/out/f.mol?v=2");
  });

  it("keys the cache by file id", async () => {
    const clock = clocked();
    const cache = new PreviewUrlCache({ now: clock.now });
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return buildPreviewPayload(`/api/files/${calls}.mol`, { now: clock.now() });
    };
    await cache.resolve("a", fetcher);
    await cache.resolve("b", fetcher);
    assert.equal(calls, 2);
    cache.clear("a");
    assert.equal(cache.peek("a"), null);
    assert.notEqual(cache.peek("b"), null);
  });

  it("collapses concurrent requests for the same file into one fetch", async () => {
    const clock = clocked();
    const cache = new PreviewUrlCache({ now: clock.now });
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return buildPreviewPayload("/api/files/u1/p1/out/f.mol", { now: clock.now() });
    };
    const [first, second, third] = await Promise.all([
      cache.resolve("f1", fetcher),
      cache.resolve("f1", fetcher),
      cache.resolve("f1", fetcher),
    ]);
    assert.equal(calls, 1);
    assert.equal(first, second);
    assert.equal(second, third);
  });

  it("fails loudly when the route answers without a download_url", async () => {
    const cache = new PreviewUrlCache({ now: () => 0 });
    await assert.rejects(
      cache.resolve("f1", async () => ({ download_url: "", expiresAt: 0 })),
      /preview_url_missing/,
    );
    // 失败不能留下 inflight 残影：下一次调用必须真的重试。
    assert.equal(await cache.resolve("f1", async () => buildPreviewPayload("/ok", { now: 0 })), "/ok");
  });
});
