import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { DOWNLOAD_TOKEN_TTL_MS, encodeResultsRef, signDownloadToken } from "@/lib/file-download";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";
import { assertSameOrigin, readJsonObject } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BODY_LIMIT = 64 * 1024;
const MAX_RESULT_IDS = 500;

/**
 * `POST /api/files/results/bulk-download/prepare` —— 会话结果的批量下载（两段式第一段）。
 *
 * 入参 `{session_id | run_id, path?, result_ids?, folder_names?}`，出参
 * **只有** `{token}`（`INV-03` §E1-4(b)：上游 `let{token:a}=await t.json()`，
 * 没有 `job_id`、没有 `total_bytes`、没有进度）。
 *
 * 这里刻意什么都不做：不打包、不建作业、不落盘。真正的工作在
 * `GET /api/files/results/bulk-download?token=` 里随请求流式产出 —— 上游
 * 把这条设计成「不占 API 连接的浏览器直下」，提前打包就退化成同步实现了。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, BODY_LIMIT);
    const runId = [body.session_id, body.sessionId, body.run_id, body.runId, body.result_set_id].find(
      (value) => typeof value === "string" && value.trim().length > 0,
    );
    if (typeof runId !== "string" || runId.length > 128) {
      return NextResponse.json({ error: "session_id_required" }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
    }

    // 源：自己的 run，或自己可读项目里的 run。无关用户一律 404（不泄露存在性）。
    const run = await prisma.agentRun.findUnique({ where: { id: runId }, select: { id: true, userId: true, projectId: true } });
    if (!run) return NextResponse.json({ error: "result_set_not_found" }, { status: 404 });
    if (run.userId !== userId) {
      const access = await resolveProjectAccess(userId, run.projectId);
      if (!access || !canReadProject(access.role)) {
        return NextResponse.json({ error: "result_set_not_found" }, { status: 404 });
      }
    }

    const rawIds = body.result_ids ?? body.resultIds ?? body.artifact_ids;
    let resultIds: string[] | undefined;
    if (rawIds !== undefined) {
      if (!Array.isArray(rawIds)) return NextResponse.json({ error: "invalid_result_ids" }, { status: 400 });
      resultIds = [...new Set(rawIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))];
      if (!resultIds.length || resultIds.length > MAX_RESULT_IDS) {
        return NextResponse.json({ error: "invalid_result_ids" }, { status: 400 });
      }
    }

    const pathHint = typeof body.path === "string" ? body.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "" : "";
    const token = signDownloadToken({
      userId,
      kind: "results",
      ref: encodeResultsRef({ runId: run.id, resultIds, name: pathHint }),
      expiresAt: Date.now() + DOWNLOAD_TOKEN_TTL_MS,
    });

    // 只回 token。多带一个 `url` 会让前端出现两条构造下载地址的路径
    // （一条拼 token、一条用现成 url），迟早分叉。
    return NextResponse.json({ token }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "prepare_failed" }, { status: 400 });
  }
}
