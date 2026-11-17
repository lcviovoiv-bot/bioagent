import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail, readJsonObject } from "@/lib/admin/surface/http";
import { EmailChangeInvalid, acceptTos, readTosState } from "@/lib/user/self-service/account";

export const dynamic = "force-dynamic";

/**
 * `GET|POST /api/users/me/tos` —— 对应上游同名端点。
 *
 * GET：当前生效版本 + 我是否已接受 + 历史接受记录。
 * POST：接受当前版本（或显式指定 version），幂等——重复接受返回原时刻。
 *
 * 条款正文不在这个端点里：这里只记“谁在什么时候接受了哪个版本”。
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  return NextResponse.json(await readTosState(userId));
}

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = (await readJsonObject(req)) ?? {};
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
  try {
    const result = await prisma.$transaction((tx) => acceptTos(tx, userId, {
      version: typeof body.version === "string" ? body.version : undefined,
      ip,
    }));
    return NextResponse.json(result, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    if (error instanceof EmailChangeInvalid) return fail(error.reason);
    return fail("tos_accept_failed", 503);
  }
}
