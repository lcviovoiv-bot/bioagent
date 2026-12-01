import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;
const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 1000;

/**
 * `GET /api/files/all` —— 跨项目文件聚合（上游 `Ci`，`limit` 默认 500）。
 *
 * 「跨项目」的口径 = 我是归属人的项目 + 我是成员的项目。只查 `userId`
 * 会漏掉协作项目（`ProjectMember`），而只查成员会漏掉自己的项目 ——
 * 两者都要，且都用 `OR` 一次查完，避免 N 次往返。
 *
 * 分页用游标（`createdAt desc, id desc`）而不是 offset：offset 在
 * 「边翻边传新文件」时会重复/漏条，而这条接口本来就是给「最近文件」
 * 面板用的，正好是会被新上传打乱的那种列表。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const url = new URL(req.url);
  const rawLimit = Number(url.searchParams.get("limit") || DEFAULT_LIMIT);
  const limit = Number.isFinite(rawLimit) ? Math.min(MAX_LIMIT, Math.max(1, Math.trunc(rawLimit))) : DEFAULT_LIMIT;
  const cursor = url.searchParams.get("cursor") || undefined;

  const projects = await prisma.project.findMany({
    where: { OR: [{ userId }, { members: { some: { userId } } }] },
    select: { id: true, name: true },
  });
  if (!projects.length) return NextResponse.json({ files: [], next_cursor: null }, { headers: NO_STORE });
  const projectIds = projects.map((project) => project.id);
  const nameOf = new Map(projects.map((project) => [project.id, project.name]));

  const rows = await prisma.projectFile.findMany({
    where: { projectId: { in: projectIds }, kind: { not: "folder" } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: { id: true, projectId: true, name: true, relPath: true, kind: true, mime: true, size: true, createdAt: true },
  });

  const page = rows.slice(0, limit);
  const next = rows.length > limit ? page[page.length - 1]?.id ?? null : null;
  return NextResponse.json(
    {
      files: page.map((row) => ({
        file_id: row.id,
        project_id: row.projectId,
        project_name: nameOf.get(row.projectId) ?? "",
        name: row.name,
        path: row.relPath,
        kind: row.kind,
        mime: row.mime,
        size: Number(row.size),
        created_at: row.createdAt.toISOString(),
      })),
      next_cursor: next,
    },
    { headers: NO_STORE },
  );
}
