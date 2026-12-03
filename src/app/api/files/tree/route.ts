import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import {
  buildFileTree,
  hasPrefix,
  MAX_TREE_ROWS,
  parseTreePrefix,
  projectRelativeSegments,
  type TreeEntry,
} from "@/lib/files/directory";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET /api/files/tree?project_id=&path=` —— 上游 `Rk`。
 *
 * `?path=out` 返回以 `out` 为根的那棵子树（嵌套 `children`），不是整个
 * 项目的平铺列表。行数由 `MAX_TREE_ROWS` 兜底，超过即打 `truncated` ——
 * 一次拉回一万行会让前端渲染卡死，宁可让用户再展开一次。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const url = new URL(req.url);
  const projectId = url.searchParams.get("project_id") || url.searchParams.get("projectId") || "";
  if (!projectId) return NextResponse.json({ error: "project_id_required" }, { status: 400, headers: NO_STORE });

  const prefix = parseTreePrefix(url.searchParams.get("path"));
  if (!prefix.ok) return NextResponse.json({ error: prefix.error }, { status: 400, headers: NO_STORE });

  const access = await resolveProjectAccess(userId, projectId);
  if (!access || !canReadProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404, headers: NO_STORE });
  }
  const ownerId = access.project.userId;

  const rows = await prisma.projectFile.findMany({
    where: { projectId },
    orderBy: [{ createdAt: "asc" }],
    take: MAX_TREE_ROWS,
    select: { id: true, name: true, relPath: true, kind: true, mime: true, size: true, createdAt: true },
  });

  const entries: TreeEntry[] = [];
  for (const row of rows) {
    const segments = projectRelativeSegments(row.relPath, ownerId, projectId);
    if (!segments) continue;
    if (!hasPrefix(segments, prefix.segments)) continue;
    // 只保留请求根**之下**的条目：请求根本身不算它自己的子项。
    const rest = segments.slice(prefix.segments.length);
    if (!rest.length) continue;
    entries.push({ segments: rest, row });
  }

  const tree = buildFileTree(entries);
  return NextResponse.json(
    { project_id: projectId, path: prefix.segments.join("/"), nodes: tree.nodes, truncated: tree.truncated },
    { headers: NO_STORE },
  );
}
