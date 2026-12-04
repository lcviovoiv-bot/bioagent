import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail, readJsonObject } from "@/lib/admin/surface/http";
import {
  PERSONALIZATION_LIMITS,
  PreferenceInvalid,
  readPersonalization,
  writePersonalization,
} from "@/lib/user/self-service/preferences";

export const dynamic = "force-dynamic";

/**
 * `GET|PUT /api/users/me/personalization` —— 对应上游同名端点。
 *
 * 会进入对话上下文的资料文本：显示名、职位、研究方向、自定义指令。
 * PUT 是合并而非替换（未传的字段保持不变），每字段有硬长度上限。
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  return NextResponse.json({ ...(await readPersonalization(userId)), limits: PERSONALIZATION_LIMITS });
}

export async function PUT(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const fields = Object.keys(PERSONALIZATION_LIMITS) as (keyof typeof PERSONALIZATION_LIMITS)[];
  const unsupported = Object.keys(body).filter((key) => !fields.includes(key as keyof typeof PERSONALIZATION_LIMITS));
  if (unsupported.length) return fail(`unsupported_fields:${unsupported.join(",")}`);

  const patch: Record<string, string> = {};
  for (const field of fields) {
    const value = body[field];
    if (value === undefined) continue;
    if (typeof value !== "string") return fail(`invalid_${field}`);
    patch[field] = value;
  }
  try {
    const doc = await prisma.$transaction((tx) => writePersonalization(tx, userId, patch));
    return NextResponse.json({ ...doc, limits: PERSONALIZATION_LIMITS });
  } catch (error) {
    if (error instanceof PreferenceInvalid) return fail(error.reason, error.reason.endsWith("_too_long") ? 413 : 400);
    return fail("personalization_write_failed", 503);
  }
}
