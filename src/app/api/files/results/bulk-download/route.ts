import { NextResponse } from "next/server";
import { Readable } from "node:stream";

import { prisma } from "@/lib/db";
import {
  contentDisposition,
  decodeResultsRef,
  BulkDownloadError,
  verifyDownloadToken,
  zipEntriesForResults,
  zipReadable,
} from "@/lib/file-download";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

function stamp(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * `GET /api/files/results/bulk-download?token=…` —— 会诊结果的批量下载（两段式第二段）。
 *
 * **流式**：`zipReadable` 边读产物边产出 ZIP 字节，响应不带
 * `Content-Length`（大小在打包过程中才知道）。这是本项目必须避免
 * `fetch + blob` 的原因 —— 几十 GB 的包在浏览器里唯一可行的形态就是
 * 「导航到这个 URL，让浏览器自己写盘」。
 *
 * 不认 Cookie，只认令牌；令牌里的 `userId` 再走一次项目读权限判定，
 * 因为授权可能在 prepare 之后被撤销（令牌有效期 10 分钟内）。
 */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") || "";
  if (!token) return NextResponse.json({ error: "token_required" }, { status: 401, headers: NO_STORE });

  const payload = verifyDownloadToken(token);
  if (payload === "expired") return NextResponse.json({ error: "token_expired" }, { status: 410, headers: NO_STORE });
  if (!payload || payload.kind !== "results") {
    return NextResponse.json({ error: "invalid_token" }, { status: 403, headers: NO_STORE });
  }

  const ref = decodeResultsRef(payload.ref);
  if (!ref) return NextResponse.json({ error: "invalid_token" }, { status: 403, headers: NO_STORE });

  const run = await prisma.agentRun.findUnique({ where: { id: ref.runId }, select: { id: true, userId: true, projectId: true } });
  if (!run) return NextResponse.json({ error: "result_set_not_found" }, { status: 404, headers: NO_STORE });
  if (run.userId !== payload.userId) {
    const access = await resolveProjectAccess(payload.userId, run.projectId);
    if (!access || !canReadProject(access.role)) {
      return NextResponse.json({ error: "result_set_not_found" }, { status: 404, headers: NO_STORE });
    }
  }

  try {
    const { entries } = await zipEntriesForResults({
      userId: payload.userId,
      runId: run.id,
      artifactIds: ref.resultIds.length ? ref.resultIds : undefined,
    });
    const filename = `${ref.name || "results"}-${stamp()}.zip`;
    // Node Readable → Web ReadableStream：Response 的 body 只认后者。
    const body = Readable.toWeb(zipReadable(entries)) as ReadableStream<Uint8Array>;
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": contentDisposition(filename),
        "X-Content-Type-Options": "nosniff",
        "X-Archive-File-Count": String(entries.length),
        ...NO_STORE,
      },
    });
  } catch (error) {
    const code = error instanceof BulkDownloadError ? error.code : "archive_unavailable";
    const status = error instanceof BulkDownloadError ? error.status : 503;
    return NextResponse.json({ error: code }, { status, headers: NO_STORE });
  }
}
