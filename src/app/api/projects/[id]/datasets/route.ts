import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";
import { parsePagination } from "../../../agent/sessions/_lib/sessions";

/**
 * `GET /api/projects/[id]/datasets` —— 项目内数据集集合。
 *
 * `sizeBytes` 是 BigInt（Prisma），JSON 化会直接抛 `Do not know how to serialize
 * a BigInt`，所以这里统一转成字符串——与 `GET /api/projects` 根端点的既有口径
 * 一致，前端不需要为两个端点写两种解析。
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id } = await params;
  const access = await resolveProjectAccess(userId, id);
  if (!access || !canReadProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }

  const { take, skip } = parsePagination(new URL(req.url).searchParams, { take: 50, max: 200 });
  const [rows, total] = await Promise.all([
    prisma.dataset.findMany({
      where: { projectId: id },
      include: { objects: { orderBy: { createdAt: "asc" } } },
      orderBy: { createdAt: "desc" },
      take,
      skip,
    }),
    prisma.dataset.count({ where: { projectId: id } }),
  ]);

  return NextResponse.json({
    projectId: id,
    datasets: rows.map((dataset) => ({
      ...dataset,
      objects: dataset.objects.map((object) => ({ ...object, sizeBytes: object.sizeBytes.toString() })),
    })),
    total,
  });
}
