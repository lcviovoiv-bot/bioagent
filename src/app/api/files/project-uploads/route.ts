import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { canReadProject, listAccessibleProjects, resolveProjectAccess } from "@/lib/projects/access";
import { projectRelativeSegments } from "@/lib/files/directory";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

/**
 * `GET /api/files/project-uploads`
 *
 * Lists user-uploaded files (`kind` not in `["folder", "output", "plot"]`)
 * scoped to either `?project_id=` or all projects readable by the caller.
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const url = new URL(req.url);
  const projectId = (url.searchParams.get("project_id") || url.searchParams.get("projectId") || "").trim();
  const rawLimit = Number(url.searchParams.get("limit") || DEFAULT_LIMIT);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(MAX_LIMIT, Math.max(1, Math.trunc(rawLimit)))
    : DEFAULT_LIMIT;
  const cursor = url.searchParams.get("cursor") || undefined;

  const projectInfo = new Map<string, { ownerId: string; name: string }>();
  if (projectId) {
    const access = await resolveProjectAccess(userId, projectId);
    if (!access || !canReadProject(access.role)) {
      return NextResponse.json({ error: "project_not_found" }, { status: 404, headers: NO_STORE });
    }
    projectInfo.set(access.project.id, { ownerId: access.project.userId, name: access.project.name });
  } else {
    const accessible = await listAccessibleProjects(userId);
    if (!accessible.length) {
      return NextResponse.json({ files: [], next_cursor: null }, { headers: NO_STORE });
    }
    const projects = await prisma.project.findMany({
      where: { id: { in: accessible.map((project) => project.id) } },
      select: { id: true, userId: true, name: true },
    });
    for (const project of projects) {
      projectInfo.set(project.id, { ownerId: project.userId, name: project.name });
    }
  }

  const rows = await prisma.projectFile.findMany({
    where: {
      projectId: { in: [...projectInfo.keys()] },
      kind: { notIn: ["folder", "output", "plot"] },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      projectId: true,
      name: true,
      relPath: true,
      kind: true,
      mime: true,
      size: true,
      sha256: true,
      uploadMethod: true,
      sourceRef: true,
      createdAt: true,
    },
  });

  const page = rows.slice(0, limit);
  const files: Array<Record<string, unknown>> = [];
  for (const row of page) {
    const allowed = await resolveProjectFileAccess(userId, row);
    if (!allowed) continue;
    const info = projectInfo.get(row.projectId);
    const relative = info ? projectRelativeSegments(row.relPath, info.ownerId, row.projectId) : null;
    files.push({
      file_id: row.id,
      project_id: row.projectId,
      project_name: info?.name ?? "",
      name: row.name,
      path: relative ? relative.join("/") : row.relPath,
      kind: row.kind,
      mime: row.mime,
      size: Number(row.size),
      sha256: row.sha256,
      upload_method: row.uploadMethod,
      created_at: row.createdAt.toISOString(),
    });
  }

  return NextResponse.json(
    {
      ...(projectId ? { project_id: projectId } : {}),
      files,
      next_cursor: rows.length > limit ? page[page.length - 1]?.id ?? null : null,
    },
    { headers: NO_STORE },
  );
}
