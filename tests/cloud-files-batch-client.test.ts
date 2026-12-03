import assert from "node:assert/strict";
import test from "node:test";

import { requestBatchPlan, uploadViaBatch, type BatchSlot } from "../src/lib/uploads/batch-client";

/**
 * 浏览器侧适配器的接线：请求体形状、simple/multipart 分流、以及
 * 「服务端 part_size 优先于客户端分档」这条硬约定。
 *
 * 时序本身（退避、重签、续传）由 `cloud-files-upload-batch.test.ts` 覆盖，
 * 这里只钉「接错线」这类错误 —— 少一个字段、把 part_size 换成客户端算的，
 * 都能在这里被抓到。
 */

const MB = 1024 * 1024;

type Call = { url: string; init?: RequestInit };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function chunker(calls: Call[]): (file: { filename: string }, start: number, end: number) => Promise<Blob> {
  return async (_file, start, end) => {
    calls.push({ url: `chunk:${start}-${end}` });
    return new Blob([new Uint8Array(end - start)]);
  };
}

test("A06-BC1: batch 计划请求把 size/mime 原样送给服务端，idempotency_key 透传", async () => {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return json({
      files: [
        {
          file_id: "f1",
          filename: "a.csv",
          s3_path: "u/p/in/a.csv",
          upload_type: "simple",
          upload_url: "/api/object-store/put?k=a",
          upload_fields: { key: "u/p/in/a.csv", policy: "p" },
        },
      ],
      expires_at: "2026-12-01T00:00:00.000Z",
    });
  };
  const plan = await requestBatchPlan({
    files: [{ filename: "a.csv", size: 12, mime_type: "text/csv" }],
    projectId: "proj_1",
    idempotencyKey: "idem-1",
    fetchImpl,
  });
  assert.equal(plan.files[0].upload_type, "simple");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/files/upload/batch");
  const body = JSON.parse(String(calls[0].init?.body));
  assert.deepEqual(body.files, [{ filename: "a.csv", size: 12, mime_type: "text/csv" }]);
  assert.equal(body.project_id, "proj_1");
  // 重发同一批必须拿到同一份 staging：幂等键少了就会多出一份孤儿会话。
  assert.equal(body.idempotency_key, "idem-1");
});

test("A06-BC2: 计划缺 upload_id 的 multipart 条目直接拒，不带着空 id 去请求分片", async () => {
  const fetchImpl = async () =>
    json({
      files: [{ file_id: "f1", filename: "a.bam", s3_path: "u/p/in/a.bam", upload_type: "multipart", upload_url: "" }],
      expires_at: "2026-12-01T00:00:00.000Z",
    });
  await assert.rejects(
    () => requestBatchPlan({ files: [{ filename: "a.bam", size: 2 * MB }], fetchImpl }),
    /batch_plan_missing_upload_id/,
  );
});

test("A06-BC3: 服务端 part_size 优先 —— 6MB 按 1MB 切 6 片，而不是客户端分档的 8MB 单片", async () => {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === "/api/files/upload/batch") {
      return json({
        files: [
          {
            file_id: "f9",
            filename: "big.fastq",
            s3_path: "u/p/in/big.fastq",
            upload_type: "multipart",
            upload_url: "",
            upload_id: "upl_9",
            part_size: MB,
          },
        ],
        expires_at: "2026-12-01T00:00:00.000Z",
      });
    }
    if (url === "/api/files/multipart/part-urls") {
      const req = JSON.parse(String(init?.body)) as { part_numbers: number[] };
      return json({
        parts: req.part_numbers.map((number) => ({ part_number: number, url: `https://s3/put?part=${number}` })),
      });
    }
    if (url === "/api/uploads/upl_9") return json({ received: [] });
    if (url === "/api/files/upload/complete") return json({ ok: true });
    if (url.startsWith("https://s3/put")) return new Response(null, { status: 200 });
    throw new Error(`unexpected ${url}`);
  };

  const result = await uploadViaBatch({
    files: [{ filename: "big.fastq", size: 6 * MB }],
    readChunk: chunker(calls),
    fetchImpl,
    sleep: async () => undefined,
  });

  assert.deepEqual(result.failed, []);
  assert.equal(result.uploaded[0].bytes, 6 * MB);
  const puts = calls.filter((call) => call.url.startsWith("https://s3/put"));
  assert.equal(puts.length, 6, "1MB × 6 片；用客户端 8MB 分档只会传 1 片，字节数就对不上");
  // 每片字节数必须与切片一致，末片取余数。
  assert.deepEqual(
    puts.map((call) => (call.init?.body as Blob).size),
    [MB, MB, MB, MB, MB, MB],
  );
});

test("A06-BC4: 一个文件失败不拖垮整批 —— 成功的照常完成，失败的逐条回报", async () => {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === "/api/files/upload/batch") {
      const slots: BatchSlot[] = [
        {
          file_id: "ok",
          filename: "ok.csv",
          s3_path: "u/p/in/ok.csv",
          upload_type: "simple",
          upload_url: "https://s3/post/ok",
          upload_fields: { key: "u/p/in/ok.csv" },
        },
        {
          file_id: "bad",
          filename: "bad.csv",
          s3_path: "u/p/in/bad.csv",
          upload_type: "simple",
          upload_url: "https://s3/post/bad",
          upload_fields: { key: "u/p/in/bad.csv" },
        },
      ];
      return json({ files: slots, expires_at: "2026-12-01T00:00:00.000Z" });
    }
    if (url === "https://s3/post/ok") return new Response(null, { status: 204 });
    if (url === "https://s3/post/bad") return json({ code: "EntityTooLarge" }, 400);
    if (url === "/api/files/upload/complete") return json({ ok: true });
    throw new Error(`unexpected ${url}`);
  };

  const result = await uploadViaBatch({
    files: [
      { filename: "ok.csv", size: 4 },
      { filename: "bad.csv", size: 4 },
    ],
    readChunk: chunker(calls),
    fetchImpl,
    sleep: async () => undefined,
  });

  assert.deepEqual(result.uploaded.map((file) => file.file_id), ["ok"]);
  assert.deepEqual(result.failed, [{ filename: "bad.csv", error: "EntityTooLarge" }]);
  // 失败项绝不能走 complete：否则服务端会把半个文件登记成一条记录。
  const completes = calls.filter((call) => call.url === "/api/files/upload/complete");
  assert.equal(completes.length, 1);
});
