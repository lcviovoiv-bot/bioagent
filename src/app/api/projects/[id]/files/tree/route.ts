import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { resolveProjectAccess } from "@/lib/projects/access";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";
import { isHiddenRunArtifact } from "@/lib/files/hidden-artifacts";
import {
  buildFileTree,
  hasPrefix,
  MAX_TREE_DEPTH,
  MAX_TREE_ROWS,
  parseTreePrefix,
  projectRelativeSegments,
  type TreeEntry,
} from "@/lib/files/directory";

export const dynamic = "force-dynamic";

/**
 * GET /api/projects/[id]/files/tree?path=<相对项目根的目录>
 *
 * 对齐上游 `GET /v2/projects/{pid}/files/tree`：
 *  - 只回当前用户**逐条可读**的条目；不可读的行直接不出现，不返回
 *    `hidden: true`（存在性本身也是信息）。
 *  - 继续过滤 `execution_trace*.ipynb` 运行态产物，与项目文件列表同口径。
 *  - 深度 8 层、单层 500 条封顶；超限返回 `truncated: true`，不返回 500。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id: projectId } = await ctx.params;
  const projectAccess = await resolveProjectAccess(userId, projectId);
  if (!projectAccess || projectAccess.role === "none") {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const url = new URL(req.url);
  const prefix = parseTreePrefix(url.searchParams.get("path"));
  if (!prefix.ok) {
    return NextResponse.json({ error: prefix.error }, { status: 400 });
  }

  const rows = await prisma.projectFile.findMany({
    where: { projectId },
    select: {
      id: true,
      projectId: true,
      name: true,
      relPath: true,
      kind: true,
      mime: true,
      size: true,
      sourceRef: true,
      createdAt: true,
    },
    orderBy: { relPath: "asc" },
    take: MAX_TREE_ROWS + 1,
  });

  const ownerUserId = projectAccess.project.userId;
  let truncated = rows.length > MAX_TREE_ROWS;
  const entries: TreeEntry[] = [];

  for (const row of rows.slice(0, MAX_TREE_ROWS)) {
    const segments = projectRelativeSegments(row.relPath, ownerUserId, projectId);
    if (!segments || !segments.length) continue;
    if (!hasPrefix(segments, prefix.segments)) continue;

    const relative = segments.slice(prefix.segments.length);
    if (!relative.length) continue;
    if (relative.length > MAX_TREE_DEPTH) {
      truncated = true;
      continue;
    }
    if (row.kind !== "folder" && isHiddenRunArtifact(row.name || relative[relative.length - 1])) {
      continue;
    }

    // 关键：权限按「这一条」判，而不是只判项目角色。任务产物跟随任务可见性，
    // 共享项目里的私有任务文件不能因为项目可读就出现在树里。
    const readable = await resolveProjectFileAccess(userId, row);
    if (!readable) continue;

    entries.push({ segments: relative, row });
  }

  const built = buildFileTree(entries);
  return NextResponse.json(
    { nodes: built.nodes, truncated: truncated || built.truncated },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
