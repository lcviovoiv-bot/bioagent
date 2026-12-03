import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { SSE_HEADERS, sseStream } from "@/lib/file-download";
import { copyRunResultsToUploads, parseDestPath, ResultCopyError } from "@/lib/files/result-copy";
import { canReadProject, requireWritableProject, resolveProjectAccess } from "@/lib/projects/access";
import { assertSameOrigin, readJsonObject } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** 与目录移动同一档（上游这条没有单独的读超时，取 SSE 族的保守值）。 */
const IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const BODY_LIMIT = 64 * 1024;
const MAX_ARTIFACTS = 50;

function stringField(body: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = body[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/**
 * `POST /api/files/results/copy-to-uploads/stream` —— 上游 `LB`（SSE）。
 *
 * 事件：`open` `{total}`、`complete` `{files_copied}`、`error` `{error}`。
 *
 * **已知差异（不伪造）**：上游逐条推 `progress`，本仓的
 * `copyRunResultsToUploads` 是一次性返回汇总（`copied/skipped/failed`），
 * 没有逐条回调，所以这里**不假装**有逐条进度 —— 只发 open/complete。
 * 要补齐需要给 `result-copy.ts` 加一个 `onProgress` 钩子，那属于 INT
 * 合并时改共享文件的范围，不在本分支的写入白名单内。
 *
 * 部分失败不算整体失败：`copied + skipped + failed` 逐条如实回报，
 * 上游也是这个语义（复制而不是移动，重名同字节跳过）。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  let body: Record<string, unknown>;
  try {
    assertSameOrigin(req);
    body = await readJsonObject(req, BODY_LIMIT);
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const runId = stringField(body, "run_id", "result_set_id", "runId", "resultSetId");
  if (!runId || runId.length > 128) return NextResponse.json({ error: "run_id_required" }, { status: 400 });

  const run = await prisma.agentRun.findUnique({ where: { id: runId }, select: { id: true, userId: true, projectId: true } });
  if (!run) return NextResponse.json({ error: "result_set_not_found" }, { status: 404 });
  if (run.userId !== userId) {
    const source = await resolveProjectAccess(userId, run.projectId);
    if (!source || !canReadProject(source.role)) return NextResponse.json({ error: "result_set_not_found" }, { status: 404 });
  }

  const destProjectId = stringField(body, "dest_project_id", "destProjectId") ?? run.projectId;
  try {
    await requireWritableProject(userId, destProjectId);
  } catch (error) {
    const status = (error as { status?: number }).status ?? 403;
    const code = (error as { code?: string }).code ?? "project_not_writable";
    return NextResponse.json({ error: code, code }, { status });
  }

  let artifactIds: string[] | undefined;
  const rawIds = body.artifact_ids ?? body.artifactIds;
  if (rawIds !== undefined) {
    if (!Array.isArray(rawIds)) return NextResponse.json({ error: "invalid_artifact_ids" }, { status: 400 });
    artifactIds = [...new Set(rawIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))];
    if (!artifactIds.length || artifactIds.length > MAX_ARTIFACTS) {
      return NextResponse.json({ error: "invalid_artifact_ids" }, { status: 400 });
    }
  }
  const destPath = stringField(body, "dest_path", "destPath");

  const stream = sseStream({
    timeoutMs: IDLE_TIMEOUT_MS,
    run: async (sse) => {
      sse.send("open", { run_id: run.id, dest_project_id: destProjectId });
      try {
        const segments = destPath === undefined ? undefined : parseDestPath(destPath);
        const result = await copyRunResultsToUploads({
          userId,
          runId: run.id,
          destProjectId,
          destSegments: segments,
          artifactIds,
        });
        sse.send("complete", {
          files_copied: result.copied.length,
          skipped: result.skipped,
          failed: result.failed,
          dest_dir: result.destDir,
          project_id: result.projectId,
        });
      } catch (error) {
        sse.send("error", { error: error instanceof ResultCopyError ? error.code : "result_copy_failed" });
      }
    },
  });

  return new Response(stream, { status: 200, headers: SSE_HEADERS });
}
