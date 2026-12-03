import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;
const BODY_LIMIT = 64 * 1024;
const MAX_IDS = 200;

/**
 * `POST /api/files/results/bulk-delete` —— 上游 `Q6`，入参 `{result_ids}`。
 *
 * 只删**行**，不删字节：产物是内容寻址的（多个 run 可能引用同一 sha256），
 * 删字节会让另一个会话的下载变成 404。孤儿字节由运维清理，比「删对了但
 * 顺手删坏别人的结果」安全。
 *
 * 权限：查询与删除都带 `ownerUserId` 条件，别人的 id 混进来只会
 * 出现在 `skipped` 里，不会报错也不会被删（不泄露存在性）。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, BODY_LIMIT);
    const raw = body.result_ids ?? body.resultIds ?? body.artifact_ids;
    if (!Array.isArray(raw)) return NextResponse.json({ error: "invalid_result_ids" }, { status: 400, headers: NO_STORE });
    const ids = [...new Set(raw.filter((id): id is string => typeof id === "string" && id.trim().length > 0))];
    if (!ids.length || ids.length > MAX_IDS) {
      return NextResponse.json({ error: "invalid_result_ids" }, { status: 400, headers: NO_STORE });
    }

    const owned = await prisma.agentArtifact.findMany({
      where: { id: { in: ids }, ownerUserId: userId },
      select: { id: true },
    });
    const ownedIds = owned.map((row) => row.id);
    const deleted = ownedIds.length
      ? await prisma.agentArtifact.deleteMany({ where: { id: { in: ownedIds }, ownerUserId: userId } })
      : { count: 0 };

    return NextResponse.json(
      {
        deleted: deleted.count,
        skipped: ids.filter((id) => !ownedIds.includes(id)),
      },
      { headers: NO_STORE },
    );
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400, headers: NO_STORE });
  }
}
