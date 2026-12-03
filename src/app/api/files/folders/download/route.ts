import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";
import { projectRelativeSegments } from "@/lib/files/directory";
import { GET as projectFolderArchiveGET } from "@/app/api/projects/[id]/files/archive/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET /api/files/folders/download`
 *
 * Downloads a project folder as a reproducible ZIP by delegating directly to
 * `GET /api/projects/[id]/files/archive`. Supports either:
 *  - `?project_id=<id>&path=<rel>` (also accepts `projectId` / `folder_path`)
 *  - `?folder_id=<ProjectFile.id>` (resolved with `resolveProjectFileAccess`)
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const url = new URL(req.url);
  const folderId = (url.searchParams.get("folder_id") || url.searchParams.get("folderId") || "").trim();
  let projectId = (url.searchParams.get("project_id") || url.searchParams.get("projectId") || "").trim();
  let folderPath = url.searchParams.get("path") ?? url.searchParams.get("folder_path") ?? "";

  if (folderId) {
    const folder = await prisma.projectFile.findUnique({
      where: { id: folderId },
      select: { id: true, projectId: true, relPath: true, kind: true, sourceRef: true },
    });
    if (!folder || folder.kind !== "folder") {
      return NextResponse.json({ error: "folder_not_found" }, { status: 404, headers: NO_STORE });
    }
    const access = await resolveProjectFileAccess(userId, folder);
    if (!access) {
      return NextResponse.json({ error: "folder_not_found" }, { status: 404, headers: NO_STORE });
    }
    const segments = projectRelativeSegments(folder.relPath, access.project.userId, folder.projectId);
    if (!segments) {
      return NextResponse.json({ error: "folder_not_found" }, { status: 404, headers: NO_STORE });
    }
    projectId = folder.projectId;
    folderPath = segments.join("/");
  }

  if (!projectId) {
    return NextResponse.json({ error: "project_id_required" }, { status: 400, headers: NO_STORE });
  }

  const forwarded = new URL(req.url);
  forwarded.searchParams.set("path", folderPath);
  return projectFolderArchiveGET(
    new Request(forwarded.toString(), { method: "GET", headers: req.headers }),
    { params: Promise.resolve({ id: projectId }) },
  );
}
