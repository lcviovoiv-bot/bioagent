import { NextResponse } from "next/server";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

import { contentDisposition, readBulkJob, verifyDownloadToken } from "@/lib/file-download";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET /api/files/bulk-download/download?token=…` —— 打包完成后的直链。
 *
 * 这个路由**不认 Cookie**，只认令牌：`complete` 事件把 URL 交给浏览器，
 * 浏览器可能在新标签页/下载管理器里发起请求，那时既没有同源上下文也
 * 不建议依赖 Cookie。令牌绑定了 (userId, jobId)，换一个 job 验不过。
 */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") || "";
  if (!token) return NextResponse.json({ error: "token_required" }, { status: 401, headers: NO_STORE });

  const payload = verifyDownloadToken(token);
  if (payload === "expired") return NextResponse.json({ error: "token_expired" }, { status: 410, headers: NO_STORE });
  if (!payload || payload.kind !== "files") {
    return NextResponse.json({ error: "invalid_token" }, { status: 403, headers: NO_STORE });
  }

  const job = readBulkJob(payload.ref);
  // 令牌里的 userId 必须与作业的属主一致：作业 id 是随机的，但随机不等于
  // 授权 —— 别人的令牌不该能换到我的包。
  if (!job || job.userId !== payload.userId) return NextResponse.json({ error: "job_not_found" }, { status: 404, headers: NO_STORE });
  if (job.status === "cancelled") return NextResponse.json({ error: "job_cancelled" }, { status: 410, headers: NO_STORE });
  if (job.status !== "ready") return NextResponse.json({ error: "job_not_ready" }, { status: 409, headers: NO_STORE });

  let size: number;
  try {
    size = (await stat(job.outPath)).size;
  } catch {
    // 临时目录被清理（或进程重启）后作业表已失效，如实回 404 而不是空包。
    return NextResponse.json({ error: "archive_expired" }, { status: 404, headers: NO_STORE });
  }

  const body = Readable.toWeb(createReadStream(job.outPath)) as ReadableStream<Uint8Array>;
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Length": String(size),
      "Content-Disposition": contentDisposition(job.filename),
      "X-Content-Type-Options": "nosniff",
      "X-Archive-File-Count": String(job.filesCount),
      ...NO_STORE,
    },
  });
}
