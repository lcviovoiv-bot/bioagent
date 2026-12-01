import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { requireLinkedUser } from "@/lib/control/session-user";
import {
  bulkJobDownloadUrl,
  BulkDownloadError,
  bulkJobCount,
  cancelBulkJob,
  createBulkJob,
  readBulkJob,
  runBulkJob,
  SSE_HEADERS,
  sweepBulkJobs,
  sseStream,
  zipEntriesForFilePaths,
} from "@/lib/file-download";
import { assertSameOrigin, readJsonObject } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * 空闲超时 30 分钟（`INV-03` §E1-4(a)：`18e5`）。
 *
 * 注意是**空闲**而不是总时长：每写一个条目就重置一次。一个 40 分钟的合法
 * 大包不该被砍，而一个卡住的连接 30 分钟必须收掉 —— 这也是上游选择
 * `d()` 重置计时的原因。
 */
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const BODY_LIMIT = 512 * 1024;

function stamp(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * `POST /api/files/bulk-download/stream` —— 项目文件的批量下载（SSE）。
 *
 * 入参 `{project_id, path, file_keys, folder_names}`；事件：
 *  - `progress` `{index, name, total}` —— 每打包完一个条目
 *  - `complete` `{download_url, filename, size, files_count}` —— 上游载荷，逐字段一致
 *  - `error`    `{error}` —— 失败或空闲超时
 *
 * 两种实现方式的分工：SSE 只负责**进度**，包在后台写临时文件，`complete`
 * 里给一条带令牌的直链。上游也是这个分工（`download_url` 指向已存在的
 * 包），这样浏览器不必用一个还开着的 SSE 连接去承载几十 GB 的字节。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  let body: Record<string, unknown>;
  try {
    assertSameOrigin(req);
    body = await readJsonObject(req, BODY_LIMIT);
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
  }

  const keys = body.file_keys ?? body.fileKeys ?? body.paths;
  const projectId = typeof body.project_id === "string" ? body.project_id : typeof body.projectId === "string" ? body.projectId : "";
  if (!Array.isArray(keys) || keys.length === 0) {
    return NextResponse.json({ error: "file_keys_required" }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
  }
  if (!projectId) {
    return NextResponse.json({ error: "project_id_required" }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
  }

  const pathHint = typeof body.path === "string" ? body.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "" : "";
  const filename = `${pathHint || "files"}-${stamp()}.zip`;
  const job = createBulkJob({
    userId,
    filename,
    // 包体走系统临时目录：它不需要被任何 Web 请求静态服务，只由下面的
    // download 路由按令牌读取。
    outPath: join(tmpdir(), "bioagent-bulk-download", `${randomBytes(8).toString("hex")}.zip`),
  });
  void sweepBulkJobs();

  const stream = sseStream({
    timeoutMs: IDLE_TIMEOUT_MS,
    // 空闲超时必须收掉作业：一个卡死的连接不能留下永远没人读的几十 GB 临时包。
    onTimeout: () => cancelBulkJob({ jobId: job.id, userId }),
    run: async (sse) => {
      // 首字节立刻发：反代要看到响应体才会把连接从「等待」切成「流式」。
      sse.send("open", { job_id: job.id });
      try {
        const { entries } = await zipEntriesForFilePaths(userId, keys as string[]);
        const finished = await runBulkJob(job, entries, {
          onProgress: (info) => sse.send("progress", { index: info.index, name: info.name, total: info.total }),
        });
        if (finished.status === "ready") {
          sse.send("complete", {
            download_url: bulkJobDownloadUrl(finished),
            filename: finished.filename,
            size: finished.size,
            files_count: finished.filesCount,
          });
        } else if (finished.status !== "cancelled") {
          sse.send("error", { error: finished.error || "archive_unavailable" });
        }
      } catch (error) {
        sse.send("error", { error: error instanceof BulkDownloadError ? error.code : "archive_unavailable" });
      }
    },
  });

  return new Response(stream, { status: 200, headers: SSE_HEADERS });
}

/**
 * `DELETE /api/files/bulk-download/stream?job_id=…`
 *
 * 上游**没有**服务端取消端点（只有 `AbortController`，`INV-03` §3 #6 把它
 * 记为已知缺陷）。这里补一条显式的，作为正向差异：客户端断开后服务端
 * 仍需有人告诉它「别再打包了」，否则一个 50GB 的包会继续写盘。
 */
export async function DELETE(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const url = new URL(req.url);
  const jobId = url.searchParams.get("job_id") || "";
  if (!jobId) return NextResponse.json({ error: "job_id_required" }, { status: 400 });
  const job = readBulkJob(jobId);
  if (!job || job.userId !== userId) return NextResponse.json({ error: "job_not_found" }, { status: 404 });
  cancelBulkJob({ jobId, userId });
  return NextResponse.json({ cancelled: true, jobs: bulkJobCount() }, { headers: { "Cache-Control": "private, no-store" } });
}
