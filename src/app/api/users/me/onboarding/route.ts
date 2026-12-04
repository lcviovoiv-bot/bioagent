import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail, readJsonObject } from "@/lib/admin/surface/http";
import {
  OnboardingInvalid,
  applyOnboardingPatch,
  readOnboarding,
  writeOnboarding,
  type OnboardingPatch,
} from "@/lib/user/self-service/onboarding";

export const dynamic = "force-dynamic";

/**
 * `GET|PATCH /api/users/me/onboarding` —— 对应上游同名端点。
 *
 * GET：当前游标 + 已完成步骤。
 * PATCH：`completeStep`（完成一步，游标前进）、`setStep`（强跳）、
 *        `dismiss`（忽略/恢复）、`restart`（重置回 welcome）。
 *
 * 幂等：重复完成同一步不会重复计数，也不会把游标往回拨；`restart` 是唯一的回退入口。
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  return NextResponse.json(await readOnboarding(userId));
}

export async function PATCH(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const allowed = ["completeStep", "setStep", "dismiss", "restart"];
  const unsupported = Object.keys(body).filter((key) => !allowed.includes(key));
  if (unsupported.length) return fail(`unsupported_fields:${unsupported.join(",")}`);
  if (body.dismiss !== undefined && typeof body.dismiss !== "boolean") return fail("invalid_dismiss");
  if (body.restart !== undefined && typeof body.restart !== "boolean") return fail("invalid_restart");

  const patch = {
    completeStep: typeof body.completeStep === "string" ? body.completeStep : undefined,
    setStep: typeof body.setStep === "string" ? body.setStep : undefined,
    dismiss: body.dismiss as boolean | undefined,
    restart: body.restart as boolean | undefined,
  } as OnboardingPatch;

  try {
    const current = await readOnboarding(userId);
    const next = applyOnboardingPatch(current, patch);
    const written = await prisma.$transaction((tx) => writeOnboarding(tx, userId, next));
    return NextResponse.json(written);
  } catch (error) {
    if (error instanceof OnboardingInvalid) return fail(error.reason);
    return fail("onboarding_write_failed", 503);
  }
}
