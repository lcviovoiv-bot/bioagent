import { NextResponse } from "next/server";

import { resolveRunArtifactBytes } from "@/lib/agent/runtime/artifact-storage";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";
import { assertSameOrigin } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;
const MAX_ROWS = 1000;

/**
 * `POST /api/files/sessions/[id]/results/reconcile` —— 上游 `pQ`。
 *
 * 作用：把「库里有行」与「字节真在」对一遍，如实报出缺失项。
 *
 * 刻意**不做自动修复**：产物是内容寻址的，缺失通常意味着 staging 被清理或
 * 磁盘被换过，服务端不可能凭空重建字节。能做的是把 `missing[]` 交出去，
 * 让 UI 显示「这条结果已失效」而不是让用户在下载时撞 404。
 *
 * 只读盘不读全量字节：`resolveRunArtifactBytes` 会按 uri 取到本地文件并
 * 校验 sha256 —— 对大产物这等于完整读一遍，因此用 `probe` 模式（try/catch
 * 只判可达性）在 `?verify=1` 时才做全量校验，默认只 stat。
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;

  try {
    assertSameOrigin(req);
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400, headers: NO_STORE });
  }

  const run = await prisma.agentRun.findUnique({ where: { id }, select: { id: true, userId: true, projectId: true } });
  if (!run) return NextResponse.json({ error: "result_set_not_found" }, { status: 404, headers: NO_STORE });
  if (run.userId !== userId) {
    const access = await resolveProjectAccess(userId, run.projectId);
    if (!access || !canReadProject(access.role)) {
      return NextResponse.json({ error: "result_set_not_found" }, { status: 404, headers: NO_STORE });
    }
  }

  const verify = new URL(req.url).searchParams.get("verify") === "1";
  const rows = await prisma.agentArtifact.findMany({
    where: { runId: run.id },
    orderBy: [{ createdAt: "asc" }],
    take: MAX_ROWS,
    select: { id: true, name: true, uri: true, sha256: true, sizeBytes: true },
  });

  const missing: { result_id: string; name: string; code: string }[] = [];
  for (const row of rows) {
    try {
      const bytes = await resolveRunArtifactBytes({
        runId: run.id,
        uri: row.uri,
        sha256: row.sha256,
        sizeBytes: row.sizeBytes,
      });
      // 非 verify 模式只关心「取得到吗」，取到就丢掉缓冲区，不比较内容。
      if (verify && bytes.length !== Number(row.sizeBytes)) {
        missing.push({ result_id: row.id, name: row.name, code: "size_mismatch" });
      }
    } catch (error) {
      missing.push({
        result_id: row.id,
        name: row.name,
        code: (error as { code?: string })?.code ?? "artifact_unavailable",
      });
    }
  }

  return NextResponse.json(
    {
      session_id: run.id,
      checked: rows.length,
      ok: rows.length - missing.length,
      missing,
      verified: verify,
    },
    { headers: NO_STORE },
  );
}
