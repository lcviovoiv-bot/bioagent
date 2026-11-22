import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
    const body = (await req.json().catch(() => null)) as { name?: unknown; parent?: unknown } | null;
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 80 || /[\/\x00-\x1f]/.test(name)) {
      return NextResponse.json({ error: "invalid_folder_name" }, { status: 400 });
    }
    const project = await prisma.project.findFirst({ where: { userId }, orderBy: { createdAt: "asc" }, select: { id: true } });
    if (!project) return NextResponse.json({ error: "project_not_found" }, { status: 404 });
    const parent = typeof body?.parent === "string" && body.parent.startsWith(userId + "/") ? body.parent : userId + "/" + project.id + "/folders";
    const existing = await prisma.projectFile.findFirst({ where: { projectId: project.id, kind: "folder", name, relPath: { startsWith: parent } }, select: { id: true } });
    if (existing) return NextResponse.json({ error: "folder_exists" }, { status: 409 });
    const folder = await prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind: "folder",
        name,
        relPath: parent + "/" + crypto.randomUUID(),
        mime: "inode/directory",
        size: BigInt(0),
        uploadMethod: "folder",
        byteFidelity: "generated",
      },
      select: { id: true, name: true, kind: true, relPath: true, createdAt: true },
    });
    return NextResponse.json({ file: folder }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "folder_create_failed" }, { status: 500 });
  }
}
