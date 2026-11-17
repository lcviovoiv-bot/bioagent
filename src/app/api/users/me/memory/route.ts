import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail, queryOf, readJsonObject } from "@/lib/admin/surface/http";
import { MemoryInvalid, createMemory, listMemory } from "@/lib/user/self-service/memory";

export const dynamic = "force-dynamic";

/**
 * `GET|POST /api/users/me/memory` —— 对应上游同名端点。
 *
 * GET：我的记忆条目（pinned 优先），支持 `kind` / `q` 过滤。
 * POST：新增一条，默认 `kind=fact`；单用户上限 200 条、单条 ≤ 2000 字。
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const q = queryOf(req);
  return NextResponse.json(await listMemory(userId, { kind: q.get("kind") ?? undefined, q: q.get("q") ?? "" }));
}

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const text = typeof body.text === "string" ? body.text : "";
  try {
    const note = await prisma.$transaction((tx) => createMemory(tx, userId, {
      text,
      kind: typeof body.kind === "string" ? body.kind : undefined,
      sourceConversationId: typeof body.sourceConversationId === "string" ? body.sourceConversationId : undefined,
      pinned: body.pinned === true,
    }));
    return NextResponse.json({ note }, { status: 201 });
  } catch (error) {
    if (error instanceof MemoryInvalid) return fail(error.reason, error.status);
    return fail("memory_create_failed", 503);
  }
}
