import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { MAX_TREE_ENTRIES, parseTreePrefix, projectRelativeSegments } from "@/lib/files/directory";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET /api/files/folder-contents?project_id=&folder_path=` —— 上游 `lG`。
 *
 * 与 `/tree` 的分工：`tree` 返回嵌套子树，这条返回**平铺的一层**。
 * 上游两个接口都存在，前者给目录树面板，后者给「打开这个文件夹」的列表，
 * 两者的消费方对结构的要求不同（列表要能直接排序/多选）。
 *
 * 显式 folder 行（`kind === "folder"`）也在结果里：它们的 relPath 末段是
 * 随机 id，展示名必须取 `name`，否则列表里会出现一串 `cmxxxx`。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const url = new URL(req.url);
  const projectId = url.searchParams.get("project_id") || url.searchParams.get("projectId") || "";
  if (!projectId) return NextResponse.json({ error: "project_id_required" }, { status: 400, headers: NO_STORE });

  const prefix = parseTreePrefix(url.searchParams.get("folder_path") ?? url.searchParams.get("path"));
  if (!prefix.ok) return NextResponse.json({ error: prefix.error }, { status: 400, headers: NO_STORE });

  const access = await resolveProjectAccess(userId, projectId);
  if (!access || !canReadProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404, headers: NO_STORE });
  }
  const ownerId = access.project.userId;

  const rows = await prisma.projectFile.findMany({
    where: { projectId },
    orderBy: [{ kind: "asc" }, { createdAt: "desc" }],
    take: MAX_TREE_ENTRIES * 4,
    select: { id: true, name: true, relPath: true, kind: true, mime: true, size: true, createdAt: true },
  });

  const items: Record<string, unknown>[] = [];
  let truncated = false;
  for (const row of rows) {
    const segments = projectRelativeSegments(row.relPath, ownerId, projectId);
    if (!segments) continue;
    if (segments.length <= prefix.segments.length) continue;
    if (!prefix.segments.every((segment, index) => segments[index] === segment)) continue;
    const rest = segments.slice(prefix.segments.length);
    const isDirectChild = rest.length === 1;
    // 深层条目折叠成「一层目录」：`out/a/b.txt` 在 `out` 的列表里只贡献 `a`。
    if (!isDirectChild && row.kind !== "folder") {
      const dirPath = prefix.segments.concat(rest[0]).join("/");
      if (items.some((item) => item.path === dirPath)) continue;
      items.push({ name: rest[0], path: dirPath, kind: "dir", folder_id: null });
      continue;
    }
    items.push({
      file_id: row.id,
      name: row.name,
      path: segments.join("/"),
      kind: row.kind === "folder" ? "dir" : "file",
      folder_id: row.kind === "folder" ? row.id : null,
      mime: row.mime,
      size: Number(row.size),
      created_at: row.createdAt.toISOString(),
    });
    if (items.length >= MAX_TREE_ENTRIES) {
      truncated = true;
      break;
    }
  }

  return NextResponse.json(
    { project_id: projectId, folder_path: prefix.segments.join("/"), items, truncated },
    { headers: NO_STORE },
  );
}
