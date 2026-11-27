import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { copyRunResultsToUploads, parseDestPath, ResultCopyError } from "@/lib/files/result-copy";
import { canReadProject, ProjectScopeError, requireWritableProject, resolveProjectAccess } from "@/lib/projects/access";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

const MAX_ARTIFACTS = 50;

function stringField(body: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = body[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function artifactIdsOf(body: Record<string, unknown>): string[] | undefined {
  const raw = body.artifact_ids ?? body.artifactIds;
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new ResultCopyError("invalid_artifact_ids", 400);
  const ids = [...new Set(raw.filter((id): id is string => typeof id === "string" && id.trim().length > 0))];
  if (!ids.length || ids.length > MAX_ARTIFACTS) throw new ResultCopyError("invalid_artifact_ids", 400);
  return ids;
}

/**
 * 上游 `POST /v2/files/results/copy-to-uploads/stream`（SSE）的同步版本。
 *
 * 入参 `{run_id | result_set_id, dest_project_id?, dest_path?, artifact_ids?}`。
 * 复制而不是移动；重名同字节跳过、异字节进 `failed[]`；部分失败逐条返回。
 * 语义与幂等说明见 `src/lib/files/result-copy.ts`。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 64 * 1024);

    const runId = stringField(body, "run_id", "result_set_id", "runId", "resultSetId");
    if (!runId || runId.length > 128) throw new ResultCopyError("run_id_required", 400);

    // 源：自己的 run，或自己可读项目里的 run。无关用户一律 404，不泄露存在性。
    const run = await prisma.agentRun.findUnique({
      where: { id: runId },
      select: { id: true, userId: true, projectId: true },
    });
    if (!run) throw new ResultCopyError("result_set_not_found", 404);
    if (run.userId !== userId) {
      const source = await resolveProjectAccess(userId, run.projectId);
      if (!source || !canReadProject(source.role)) throw new ResultCopyError("result_set_not_found", 404);
    }

    const destProjectId = stringField(body, "dest_project_id", "destProjectId") ?? run.projectId;
    // 写入目标沿用全仓唯一的项目写判定：不存在 404、只读 403。
    await requireWritableProject(userId, destProjectId);

    const segments = parseDestPath(body.dest_path ?? body.destPath);
    const result = await copyRunResultsToUploads({
      userId,
      runId: run.id,
      destProjectId,
      destSegments: segments,
      artifactIds: artifactIdsOf(body),
    });

    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ResultCopyError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    if (error instanceof ProjectScopeError) {
      return NextResponse.json({ code: error.code, error: error.message }, { status: error.status });
    }
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("result_copy_to_uploads_failed", {
      type: error instanceof Error ? error.name : typeof error,
    });
    return NextResponse.json({ error: "result_copy_failed" }, { status: 500 });
  }
}
