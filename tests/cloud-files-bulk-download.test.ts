import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import JSZip from "jszip";

import {
  BulkDownloadError,
  bulkJobDownloadUrl,
  cancelBulkJob,
  createBulkJob,
  decodeResultsRef,
  encodeResultsRef,
  MAX_BULK_ENTRIES,
  planZipEntries,
  readBulkJob,
  resultsDownloadUrl,
  runBulkJob,
  signDownloadToken,
  verifyDownloadToken,
  writeZipFile,
  zipReadable,
  type ZipEntry,
} from "../src/lib/file-download";

/**
 * A06 · 批量下载二分（INV-03 §E1-4 / §4.3）。
 *
 * 两条链路必须**是两条**：
 *  - 项目文件：SSE 出进度 + `complete {download_url, filename, size, files_count}`；
 *  - 会话结果：`prepare → {token}` → `GET ?token=`（浏览器直链）。
 *
 * 共同的地基是同一套令牌与同一个 ZIP 写出器，因此这里测的就是这两块：
 * 令牌能不能被换掉/重放，ZIP 能不能被第三方解包器读出来。
 */

function entry(name: string, bytes: Buffer): ZipEntry {
  return { name, size: bytes.length, read: async () => bytes };
}

function streamEntry(name: string, chunks: Buffer[]): ZipEntry {
  return {
    name,
    size: chunks.reduce((sum, chunk) => sum + chunk.length, 0),
    open: async function* () {
      for (const chunk of chunks) yield chunk;
    },
  };
}

test("A06-BD1: 下载令牌绑定 userId/kind/ref，改一个字节就失效", () => {
  const token = signDownloadToken({ userId: "u1", kind: "results", ref: "run_1~a,b~x", expiresAt: Date.now() + 60_000 });
  const payload = verifyDownloadToken(token);
  assert.ok(payload && payload !== "expired");
  assert.equal(payload.userId, "u1");
  assert.equal(payload.kind, "results");
  assert.equal(payload.ref, "run_1~a,b~x");

  // 篡改载荷（换 userId）：签名不再匹配。
  const raw = Buffer.from(token, "base64url").toString("utf8");
  const tampered = Buffer.from(raw.replace("|u1|", "|u2|")).toString("base64url");
  assert.equal(verifyDownloadToken(tampered), null);

  // 换 kind 也要失效：结果包令牌不能拿去换项目包。
  const swappedKind = Buffer.from(raw.replace("|results|", "|files|")).toString("base64url");
  assert.equal(verifyDownloadToken(swappedKind), null);

  assert.equal(verifyDownloadToken("garbage"), null);
  assert.equal(verifyDownloadToken(""), null);
});

test("A06-BD2: 令牌过期单独返回 expired（路由要回 410 让前端重新 prepare）", () => {
  const token = signDownloadToken({ userId: "u1", kind: "files", ref: "job_1", expiresAt: Date.now() - 1 });
  assert.equal(verifyDownloadToken(token), "expired");
});

test("A06-BD3: 两个直链构造器只产出 URL，不 fetch", () => {
  assert.equal(resultsDownloadUrl("abc+/=").startsWith("/api/files/results/bulk-download?token="), true);
  // token 必须被完整 URL 编码，否则 `+`/`/` 会在查询串里被重新解释。
  assert.equal(resultsDownloadUrl("a+b/c="), "/api/files/results/bulk-download?token=a%2Bb%2Fc%3D");

  const job = createBulkJob({ userId: "u1", filename: "files-2026-12-01.zip", outPath: join(tmpdir(), "never-written.zip") });
  const url = bulkJobDownloadUrl(job);
  assert.ok(url.startsWith("/api/files/bulk-download/download?token="));
  const token = decodeURIComponent(url.split("token=")[1]);
  const payload = verifyDownloadToken(token);
  assert.ok(payload && payload !== "expired");
  assert.equal(payload.ref, job.id);
});

test("A06-BD4: 结果 ref 三段可往返，且不含令牌分隔符", () => {
  const ref = encodeResultsRef({ runId: "run_1", resultIds: ["a", "b"], name: "out|weird~name" });
  assert.equal(ref.includes("|"), false, "ref 不能含令牌分隔符 |");
  const decoded = decodeResultsRef(ref);
  assert.deepEqual(decoded, { runId: "run_1", resultIds: ["a", "b"], name: "out|weird~name" });
  assert.equal(decodeResultsRef("only-one-part"), null);
});

test("A06-BD5: 条目去重 / 限额 / 超限", () => {
  const entries = [entry("a.txt", Buffer.from("a")), entry("a.txt", Buffer.from("b")), entry("/b.txt", Buffer.from("c"))];
  assert.deepEqual(planZipEntries(entries).map((item) => item.name), ["a.txt", "b.txt"]);
  assert.throws(() => planZipEntries([]), (error: unknown) => error instanceof BulkDownloadError && error.code === "not_found");
  assert.throws(
    () => planZipEntries(Array.from({ length: MAX_BULK_ENTRIES + 1 }, (_, i) => entry(`f${i}`, Buffer.from("x")))),
    (error: unknown) => error instanceof BulkDownloadError && error.code === "too_many",
  );
});

test("A06-BD6: 写出的 ZIP 能被独立解包器读出（流式与整块两条路径）", async () => {
  const dir = await mkdtemp(join(tmpdir(), "a06-zip-"));
  const outPath = join(dir, "out.zip");
  try {
    const entries = [
      streamEntry("out/big.csv", [Buffer.from("a,b\n"), Buffer.from("1,2\n")]),
      entry("README.txt", Buffer.from("hello\n")),
    ];
    const result = await writeZipFile(entries, outPath);
    assert.equal(result.count, 2);
    assert.ok(result.bytes > 0);

    const zip = await JSZip.loadAsync(await readFile(outPath));
    assert.deepEqual(Object.keys(zip.files).filter((name) => !zip.files[name].dir).sort(), ["README.txt", "out/big.csv"]);
    assert.equal(await zip.file("out/big.csv")!.async("string"), "a,b\n1,2\n");
    assert.equal(await zip.file("README.txt")!.async("string"), "hello\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("A06-BD7: 行里的 size 与实际字节不符时整包失败（不产出半个文件）", async () => {
  const dir = await mkdtemp(join(tmpdir(), "a06-zip-bad-"));
  try {
    const bad: ZipEntry = { name: "a.txt", size: 10, read: async () => Buffer.from("short") };
    await assert.rejects(writeZipFile([bad], join(dir, "bad.zip")), (error: unknown) => error instanceof BulkDownloadError);
    // 失败后临时文件必须被删掉，否则磁盘上会堆半截包。
    await assert.rejects(readFile(join(dir, "bad.zip")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("A06-BD8: zipReadable 是流（结果包不落盘、不占内存）", async () => {
  const stream = zipReadable([entry("a.txt", Buffer.from("xyz"))]);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const zip = await JSZip.loadAsync(Buffer.concat(chunks));
  assert.equal(await zip.file("a.txt")!.async("string"), "xyz");
});

test("A06-BD9: 作业生命周期 ready/取消，取消后不再产出下载包", async () => {
  const dir = await mkdtemp(join(tmpdir(), "a06-job-"));
  try {
    const job = createBulkJob({ userId: "u1", filename: "f.zip", outPath: join(dir, "f.zip") });
    assert.equal(readBulkJob(job.id)?.status, "running");
    const progress: number[] = [];
    const finished = await runBulkJob(job, [entry("a.txt", Buffer.from("a"))], { onProgress: (info) => progress.push(info.index) });
    assert.equal(finished.status, "ready");
    assert.equal(finished.filesCount, 1);
    assert.deepEqual(progress, [1]);

    const second = createBulkJob({ userId: "u1", filename: "g.zip", outPath: join(dir, "g.zip") });
    // 别人的作业不能取消（不泄露存在性，也不给别人删文件的权力）。
    assert.equal(cancelBulkJob({ jobId: second.id, userId: "u2" }), false);
    assert.equal(cancelBulkJob({ jobId: second.id, userId: "u1" }), true);
    assert.equal(readBulkJob(second.id)?.status, "cancelled");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("A06-BD10: 包体超 4GiB 或条目超限时明确 413（不产出别人打不开的 ZIP64）", async () => {
  const huge: ZipEntry = { name: "huge.bin", size: 5 * 1024 ** 3, read: async () => Buffer.alloc(0) };
  assert.throws(() => planZipEntries([huge]), (error: unknown) => error instanceof BulkDownloadError && error.status === 413);
});
