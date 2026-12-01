import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/**
 * `GET /api/files/results?session_id=&limit=&message_id=` —— 会话结果的游标分页。
 *
 * 上游的锚点叫 `message_id`（按消息分组的结果列表）。本仓的
 * `AgentArtifact` **没有 message 列**（模型见 `prisma/schema.prisma`），
 * 所以这里把 `message_id` 当作不透明游标透传：调用方把上一次响应里的
 * `next_message_id` 原样传回来即可继续翻页。参数名保留是为了不破坏
 * 上游形状，但它的内容是 `AgentArtifact.id`，不是消息 id —— 这个差异
 * 必须写在这里，否则下一个人会去按消息表查。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const url = new URL(req.url);
  const runId = url.searchParams.get("session_id") || url.searchParams.get("run_id") || "";
  if (!runId || runId.length > 128) {
    return NextResponse.json({ error: "session_id_required" }, { status: 400, headers: NO_STORE });
  }
  const rawLimit = Number(url.searchParams.get("limit") || DEFAULT_LIMIT);
  const limit = Number.isFinite(rawLimit) ? Math.min(MAX_LIMIT, Math.max(1, Math.trunc(rawLimit))) : DEFAULT_LIMIT;
  const anchor = url.searchParams.get("message_id") || url.searchParams.get("cursor") || undefined;

  const run = await prisma.agentRun.findUnique({ where: { id: runId }, select: { id: true, userId: true, projectId: true } });
  if (!run) return NextResponse.json({ error: "result_set_not_found" }, { status: 404, headers: NO_STORE });
  if (run.userId !== userId) {
    const access = await resolveProjectAccess(userId, run.projectId);
    if (!access || !canReadProject(access.role)) {
      return NextResponse.json({ error: "result_set_not_found" }, { status: 404, headers: NO_STORE });
    }
  }

  const rows = await prisma.agentArtifact.findMany({
    where: { runId: run.id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit + 1,
    ...(anchor ? { cursor: { id: anchor }, skip: 1 } : {}),
    select: { id: true, name: true, mediaType: true, sizeBytes: true, sha256: true, createdAt: true, metadataJson: true },
  });

  const page = rows.slice(0, limit);
  return NextResponse.json(
    {
      session_id: run.id,
      results: page.map((row) => ({
        result_id: row.id,
        name: row.name,
        media_type: row.mediaType,
        size: Number(row.sizeBytes),
        sha256: row.sha256,
        created_at: row.createdAt.toISOString(),
      })),
      next_message_id: rows.length > limit ? page[page.length - 1]?.id ?? null : null,
    },
    { headers: NO_STORE },
  );
}
