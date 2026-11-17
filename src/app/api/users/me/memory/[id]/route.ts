import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail, readJsonObject } from "@/lib/admin/surface/http";
import { MemoryInvalid, deleteMemory, pinMemory } from "@/lib/user/self-service/memory";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** `DELETE /api/users/me/memory/{id}` —— 删除一条记忆（只能删自己的）。 */
export async function DELETE(req: Request, { params }: Params) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await params;
  try {
    return NextResponse.json(await prisma.$transaction((tx) => deleteMemory(tx, userId, id)));
  } catch (error) {
    if (error instanceof MemoryInvalid) return fail(error.reason, error.status);
    return fail("memory_delete_failed", 503);
  }
}

/** `PATCH /api/users/me/memory/{id}` —— `{pinned}` 置顶/取消置顶。 */
export async function PATCH(req: Request, { params }: Params) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await params;
  const body = await readJsonObject(req);
  if (!body || typeof body.pinned !== "boolean") return fail("pinned_required");
  try {
    return NextResponse.json(await prisma.$transaction((tx) => pinMemory(tx, userId, id, body.pinned as boolean)));
  } catch (error) {
    if (error instanceof MemoryInvalid) return fail(error.reason, error.status);
    return fail("memory_update_failed", 503);
  }
}
