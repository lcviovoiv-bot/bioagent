import assert from "node:assert/strict";
import test from "node:test";

import {
  deterministicUploadId,
  MAX_BATCH_FILES,
  parseBatchFiles,
  planPartSize,
  planUploadType,
} from "../src/lib/uploads/batch";
import {
  isExpiredSignature,
  isRetryableUploadFailure,
  MAX_UPLOAD_ATTEMPTS,
  PART_CONCURRENCY,
  retryDelayMs,
} from "../src/lib/uploads/retry";
import { planParts, runMultipartUpload, type UploadTransport } from "../src/lib/uploads/transfer";
import { ABSOLUTE_MAX_BYTES, DIRECT_MAX_BYTES } from "../src/lib/uploads/strategy";
import { enforceMultipartCap, multipartMaxBytes, uploadMaxBytes } from "../src/lib/uploads/session";
import { signPartToken, verifyPartToken } from "../src/lib/uploads/tokens";

/**
 * A06 · 批量上传契约（INV-03 §E1-5 / §4.4 / §4.5）。
 *
 * 三件必须钉死的事：
 *  1. `part_size` 由**服务端**下发（`planPartSize`），客户端不设常量；
 *  2. 分片并发 5、重试 4 次、退避 1s/2s/4s、只在可重试错误上退避；
 *  3. 刷新后续传：已收分片不再重传（`receivedParts`）。
 */

const MB = 1024 * 1024;

test("A06-UP1: upload_type 由体积决定，simple 只到 50MB 档", () => {
  assert.equal(planUploadType(1), "simple");
  assert.equal(planUploadType(DIRECT_MAX_BYTES), "simple");
  assert.equal(planUploadType(DIRECT_MAX_BYTES + 1), "multipart");
  assert.equal(planUploadType(10 * 1024 * MB), "multipart");
});

test("A06-UP2: 服务端下发 part_size —— 任何体积都落在 S3 的硬约束内", () => {
  assert.equal(planPartSize(1 * 1024 * MB), 8 * MB, "1GB 用最小 8MB 片");
  assert.equal(planPartSize(100 * 1024 * MB), 16 * MB, "100GB 需要 16MB 片才不超过 10000 片");

  for (const size of [50 * MB, 1024 * MB, 100 * 1024 * MB, 1024 * 1024 * MB, 5 * 1024 * 1024 * MB]) {
    const partSize = planPartSize(size);
    assert.ok(partSize >= 8 * MB, `partSize 下限：${size}`);
    assert.ok(partSize <= 5 * 1024 * MB, `partSize 上限：${size}`);
    const parts = Math.ceil(size / partSize);
    assert.ok(parts <= 10_000, `片数必须 <= 10000，实际 ${parts}（size=${size}）`);
  }
  assert.throws(() => planPartSize(0));
  assert.throws(() => planPartSize(Number.NaN));
});

test("A06-UP3: upload/batch 的 files[] 校验（数量 / 名字 / 大小）", () => {
  const files = parseBatchFiles([
    { filename: "a.fastq", size: 10, mime_type: "text/plain" },
    { filename: "b.bam", size: "20" },
  ]);
  assert.equal(files.length, 2);
  assert.equal(files[1].size, 20, "size 允许字符串（大整数走 JSON 时常见）");

  assert.throws(() => parseBatchFiles([]));
  assert.throws(() => parseBatchFiles("x"));
  assert.throws(() => parseBatchFiles(Array.from({ length: MAX_BATCH_FILES + 1 }, (_, i) => ({ filename: `f${i}`, size: 1 }))));
  for (const bad of [{ filename: "../x", size: 1 }, { filename: "a/b", size: 1 }, { filename: "", size: 1 }, { filename: "a", size: 0 }, { filename: "a", size: 1.5 }]) {
    assert.throws(() => parseBatchFiles([bad]), undefined, `bad: ${JSON.stringify(bad)}`);
  }
});

test("A06-UP4: idempotency_key 派生稳定会话 id —— 重发不产生第二份 staging", () => {
  const a = deterministicUploadId("u1", "key-1", 0);
  const b = deterministicUploadId("u1", "key-1", 0);
  assert.equal(a, b);
  assert.notEqual(deterministicUploadId("u1", "key-1", 1), a, "同一个批次里每个文件各自稳定");
  assert.notEqual(deterministicUploadId("u2", "key-1", 0), a, "换用户必换 id");
  assert.match(a, /^upl_[0-9a-f]{24}$/);
});

test("A06-UP5: 分片切片末片取余数，与服务端校验口径一致", () => {
  const parts = planParts(10 * MB + 1, 8 * MB);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0], { partNumber: 0, start: 0, end: 8 * MB });
  assert.deepEqual(parts[1], { partNumber: 1, start: 8 * MB, end: 10 * MB + 1 });
  assert.throws(() => planParts(0, 8 * MB));
  assert.throws(() => planParts(10, 0));
});

test("A06-UP6: 重试判定 —— 白名单优先于状态码", () => {
  // 可重试：白名单码，即使包成 400。
  for (const code of ["SlowDown", "RequestTimeout", "InternalError", "ServiceUnavailable", "ExpiredToken"]) {
    assert.equal(isRetryableUploadFailure({ status: 400, code }), true, code);
  }
  // 不可重试：确定性错误码，即使包成 500。
  for (const code of ["InvalidPart", "NoSuchUpload", "EntityTooSmall", "AccessDenied"]) {
    assert.equal(isRetryableUploadFailure({ status: 500, code }), false, code);
  }
  assert.equal(isRetryableUploadFailure({}), true, "无状态码 = 网络失败");
  assert.equal(isRetryableUploadFailure({ status: 408 }), true);
  assert.equal(isRetryableUploadFailure({ status: 429 }), true);
  assert.equal(isRetryableUploadFailure({ status: 503 }), true);
  assert.equal(isRetryableUploadFailure({ status: 400 }), true, "400 且无 code 是 S3 的偶发形态");
  assert.equal(isRetryableUploadFailure({ status: 404 }), false);
  assert.equal(isRetryableUploadFailure({ status: 413 }), false);
  assert.equal(isRetryableUploadFailure(null), false);
});

test("A06-UP7: 退避是 1s/2s/4s、最多 4 次尝试", () => {
  assert.equal(retryDelayMs(1), 1000);
  assert.equal(retryDelayMs(2), 2000);
  assert.equal(retryDelayMs(3), 4000);
  assert.equal(MAX_UPLOAD_ATTEMPTS, 4);
  assert.equal(PART_CONCURRENCY, 5);
});

test("A06-UP8: 分片令牌绑定分片号，过期单独判 expired（路由回 410）", () => {
  const token = signPartToken({ userId: "u1", uploadId: "upl_1", partNumber: 3, expiresAt: Date.now() + 60_000 });
  const payload = verifyPartToken(token);
  assert.ok(payload && payload !== "expired");
  assert.equal(payload.partNumber, 3);
  assert.equal(payload.uploadId, "upl_1");

  const raw = Buffer.from(token, "base64url").toString("utf8");
  const moved = Buffer.from(raw.replace("|upl_1|3|", "|upl_1|4|")).toString("base64url");
  assert.equal(verifyPartToken(moved), null, "换分片号必须失效");

  const expired = signPartToken({ userId: "u1", uploadId: "upl_1", partNumber: 0, expiresAt: Date.now() - 1 });
  assert.equal(verifyPartToken(expired), "expired");
  assert.equal(isExpiredSignature({ status: 410 }), true);
  assert.equal(isExpiredSignature({ status: 403, code: "SignatureDoesNotMatch" }), true);
  assert.equal(isExpiredSignature({ status: 400, code: "InvalidPart" }), false);
});

/** 一个可编程的假传输层：记录调用顺序，可按分片注入失败。 */
function fakeTransport(options: {
  received?: number[];
  failures?: (input: { partNumber: number; attempt: number }) => unknown | null;
} = {}) {
  const calls = {
    partUrls: [] as number[][],
    puts: [] as number[],
    sleeps: [] as number[],
    completed: 0,
    aborted: 0,
  };
  const attempts = new Map<number, number>();
  let inflight = 0;
  let maxInflight = 0;

  const transport: UploadTransport = {
    requestPartUrls: async ({ partNumbers }) => {
      calls.partUrls.push([...partNumbers]);
      return new Map(partNumbers.map((part) => [part, `/api/files/multipart/part?token=p${part}`]));
    },
    putPart: async ({ partNumber }) => {
      attempts.set(partNumber, (attempts.get(partNumber) ?? 0) + 1);
      calls.puts.push(partNumber);
      inflight += 1;
      maxInflight = Math.max(maxInflight, inflight);
      try {
        await new Promise((resolve) => setTimeout(resolve, 1));
        const failure = options.failures?.({ partNumber, attempt: attempts.get(partNumber)! });
        if (failure) throw failure;
      } finally {
        inflight -= 1;
      }
    },
    receivedParts: async () => options.received ?? [],
    complete: async () => {
      calls.completed += 1;
    },
    abort: async () => {
      calls.aborted += 1;
    },
    sleep: async (ms) => {
      calls.sleeps.push(ms);
    },
  };
  return { transport, calls, maxInflight: () => maxInflight };
}

test("A06-UP9: 12 片按 5/5/2 三个窗口取 URL，同窗口 5 路并发", async () => {
  const { transport, calls, maxInflight } = fakeTransport();
  const partSize = MB;
  const result = await runMultipartUpload({
    fileId: "upl_1",
    uploadId: "upl_1",
    sizeBytes: 12 * MB,
    partSize,
    transport,
  });
  assert.equal(result.uploadedParts, 12);
  assert.equal(result.resumedParts, 0);
  assert.deepEqual(calls.partUrls, [
    [0, 1, 2, 3, 4],
    [5, 6, 7, 8, 9],
    [10, 11],
  ]);
  assert.equal(calls.puts.length, 12);
  assert.equal(calls.completed, 1);
  assert.equal(calls.sleeps.length, 0, "全部成功时不许退避");
  assert.ok(maxInflight() <= PART_CONCURRENCY, `并发不得超过 ${PART_CONCURRENCY}，实际 ${maxInflight()}`);
});

test("A06-UP10: 刷新后续传 —— 已收分片不再重传，进度从已收字节起跳", async () => {
  const { transport, calls } = fakeTransport({ received: [0, 1, 5] });
  const progress: number[] = [];
  const result = await runMultipartUpload({
    fileId: "upl_2",
    uploadId: "upl_2",
    sizeBytes: 10 * MB,
    partSize: MB,
    transport,
    onProgress: (info) => progress.push(info.uploadedParts),
  });
  assert.equal(result.resumedParts, 3);
  assert.equal(result.uploadedParts, 7);
  assert.deepEqual([...calls.puts].sort((a, b) => a - b), [2, 3, 4, 6, 7, 8, 9]);
  assert.equal(calls.completed, 1);
  // 第一次回调就是 3（不是 0）：续传的进度条不能从零开始。
  assert.equal(progress[0], 3);
});

test("A06-UP11: 503 重试一次成功，退避恰好 1s；预签名过期走重签而非退避", async () => {
  const flaky = fakeTransport({
    failures: ({ partNumber, attempt }) => (partNumber === 2 && attempt === 1 ? { status: 503, code: "SlowDown" } : null),
  });
  await runMultipartUpload({ fileId: "u", uploadId: "u", sizeBytes: 6 * MB, partSize: MB, transport: flaky.transport });
  assert.deepEqual(flaky.calls.sleeps, [1000]);
  // 6 片 ÷ 5 路并发 = 2 个窗口，加上重试前的那次单权重签 = 3 次 part-urls 请求。
  assert.equal(flaky.calls.partUrls.length, 3);

  const expired = fakeTransport({
    failures: ({ partNumber, attempt }) => (partNumber === 1 && attempt === 1 ? { status: 410 } : null),
  });
  await runMultipartUpload({ fileId: "u", uploadId: "u", sizeBytes: 4 * MB, partSize: MB, transport: expired.transport });
  assert.deepEqual(expired.calls.sleeps, [], "签名过期是立即重签，不烧退避时间");
  assert.equal(expired.calls.partUrls.length, 2);
});

test("A06-UP12: 不可重试错误立刻抛出，且不 complete（保留会话供续传）", async () => {
  const { transport, calls } = fakeTransport({
    failures: ({ partNumber }) => (partNumber === 0 ? { status: 400, code: "InvalidPart" } : null),
  });
  await assert.rejects(
    runMultipartUpload({ fileId: "u", uploadId: "u", sizeBytes: 3 * MB, partSize: MB, transport }),
  );
  assert.deepEqual(calls.sleeps, [], "InvalidPart 不该退避");
  assert.equal(calls.completed, 0, "失败时绝不能 complete");
  assert.equal(calls.aborted, 0, "也不自动 abort：会话要留给用户重试");
  assert.equal(calls.puts.filter((part) => part === 0).length, 1, "只尝试一次");
});

test("A06-UP13: 连续 503 用尽 4 次尝试后抛出（1s/2s/4s 三次退避）", async () => {
  const { transport, calls } = fakeTransport({ failures: ({ partNumber }) => (partNumber === 0 ? { status: 503 } : null) });
  await assert.rejects(runMultipartUpload({ fileId: "u", uploadId: "u", sizeBytes: 2 * MB, partSize: MB, transport }));
  assert.equal(calls.puts.filter((part) => part === 0).length, MAX_UPLOAD_ATTEMPTS);
  assert.deepEqual(calls.sleeps, [1000, 2000, 4000]);
});

test("A06-UP14: 用户取消 → 调 abort 并抛 AbortError", async () => {
  const controller = new AbortController();
  const { transport, calls } = fakeTransport({
    failures: ({ partNumber }) => {
      if (partNumber === 1) controller.abort();
      return null;
    },
  });
  await assert.rejects(
    runMultipartUpload({ fileId: "u", uploadId: "u", sizeBytes: 6 * MB, partSize: MB, transport, signal: controller.signal }),
    (error: unknown) => (error as Error).name === "AbortError",
  );
  assert.equal(calls.aborted, 1);
  assert.equal(calls.completed, 0);
});

test("A06-UP15: 分片限额默认继承公开 50MB 限额（fail-closed），仅显式配置 BIOMNI_MAX_MULTIPART_BYTES 时放宽", () => {
  const prevUpload = process.env.BIOMNI_MAX_UPLOAD_BYTES;
  const prevMultipart = process.env.BIOMNI_MAX_MULTIPART_BYTES;
  try {
    delete process.env.BIOMNI_MAX_UPLOAD_BYTES;
    delete process.env.BIOMNI_MAX_MULTIPART_BYTES;
    assert.equal(multipartMaxBytes(), 50 * MB);
    assert.throws(() => enforceMultipartCap(80 * MB), { status: 413 });

    // 收紧公开上限且未配分片上限时，分片也必须跟着收紧，绝不能绕过。
    process.env.BIOMNI_MAX_UPLOAD_BYTES = String(10 * MB);
    assert.equal(multipartMaxBytes(), 10 * MB);
    assert.throws(() => enforceMultipartCap(11 * MB), { status: 413 });

    // 显式开启大文件分片：放宽分片上限，但不放松公开直传上限。
    delete process.env.BIOMNI_MAX_UPLOAD_BYTES;
    process.env.BIOMNI_MAX_MULTIPART_BYTES = String(1024 * MB);
    assert.equal(uploadMaxBytes(), 50 * MB);
    assert.equal(multipartMaxBytes(), 1024 * MB);
    enforceMultipartCap(80 * MB);
    assert.throws(() => enforceMultipartCap(2048 * MB), { status: 413 });

    // 非法配置一律 fail-closed 500。
    for (const bad of ["", "0", "-1", "1.5", String(10 * MB), String(ABSOLUTE_MAX_BYTES + 1)]) {
      process.env.BIOMNI_MAX_MULTIPART_BYTES = bad;
      assert.throws(() => multipartMaxBytes(), { status: 500 }, `bad: ${bad}`);
    }
  } finally {
    if (prevUpload === undefined) delete process.env.BIOMNI_MAX_UPLOAD_BYTES;
    else process.env.BIOMNI_MAX_UPLOAD_BYTES = prevUpload;
    if (prevMultipart === undefined) delete process.env.BIOMNI_MAX_MULTIPART_BYTES;
    else process.env.BIOMNI_MAX_MULTIPART_BYTES = prevMultipart;
  }
});
