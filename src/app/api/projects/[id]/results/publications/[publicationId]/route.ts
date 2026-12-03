import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { canReadProject, canWriteProject, resolveProjectAccess } from "@/lib/projects/access";
import { toPublicationDTO, unpublishProjectResult } from "@/lib/projects/results";
import { assertSameOrigin, settingsError } from "@/lib/settings/http";

/**
 * `GET /api/projects/[id]/results/publications/[publicationId]` —— 版本历史。
 * 对齐上游 `GET /v2/projects/{p}/project-files/{f}/revisions`：每次发布追加一条，
 * 撤下不删历史，所以 revisions 也能读到已撤下的版本。
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string; publicationId: string }> },
) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id, publicationId } = await params;
  const access = await resolveProjectAccess(userId, id);
  if (!access || !canReadProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }

  const row = await prisma.projectPublication.findFirst({ where: { id: publicationId, projectId: id } });
  if (!row) return NextResponse.json({ error: "publication_not_found" }, { status: 404 });
  const publication = toPublicationDTO(row);
  return NextResponse.json(
    {
      publication,
      revisions: publication.revisions,
      unpublishedAt: row.unpublishedAt ? row.unpublishedAt.toISOString() : null,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/** `DELETE` = 取消发布（对齐上游 `publications/{id}/unpublish`），行与版本历史保留。 */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string; publicationId: string }> },
) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id, publicationId } = await params;
  try {
    assertSameOrigin(req);
  } catch (error) {
    return settingsError(error);
  }

  const access = await resolveProjectAccess(userId, id);
  if (!access || !canWriteProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }

  const result = await unpublishProjectResult({ projectId: id, publicationId });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ publication: result.publication, unpublished: true });
}
