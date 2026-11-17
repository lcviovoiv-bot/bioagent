import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail, readJsonObject } from "@/lib/admin/surface/http";
import { ApiKeyInvalid, createApiKey, listApiKeys } from "@/lib/user/self-service/api-keys";

export const dynamic = "force-dynamic";

/**
 * `GET|POST /api/users/me/external-api-keys` —— 对应上游同名端点。
 *
 * GET：我的 key 列表（只有前缀，没有密文）。
 * POST：签发新 key —— **明文只在这次响应里出现一次**；同时最多 10 个未吊销 key。
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  return NextResponse.json(await listApiKeys(userId));
}

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const name = typeof body.name === "string" ? body.name : "";
  const scopes = Array.isArray(body.scopes) ? body.scopes.filter((item): item is string => typeof item === "string") : undefined;
  try {
    const result = await prisma.$transaction((tx) => createApiKey(tx, userId, { name, scopes }));
    return NextResponse.json({
      key: result.key,
      row: result.row,
      notice: "明文 key 只在这里返回一次，之后只能用前缀辨认；丢失请吊销后重签。",
    }, { status: 201 });
  } catch (error) {
    if (error instanceof ApiKeyInvalid) return fail(error.reason, error.status);
    return fail("api_key_create_failed", 503);
  }
}
