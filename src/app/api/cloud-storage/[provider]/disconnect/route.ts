import { NextResponse } from "next/server";

import { errorJson, json, mapCloudError } from "@/lib/cloud-storage/http";
import { deleteConnection } from "@/lib/cloud-storage/store";
import { isCloudProvider } from "@/lib/cloud-storage/types";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, SettingsHttpError } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `DELETE /api/cloud-storage/{provider}/disconnect`（上游 `g0`）。
 *
 * 幂等：没连过也答 `{success:true}`——上游的 `g0` 只关心「断开了没有」，
 * 删除不存在的东西不该让用户看到错误。
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { provider } = await ctx.params;
  if (!isCloudProvider(provider)) return errorJson("unsupported_provider", 404);
  try {
    assertSameOrigin(req);
    await deleteConnection(userId, provider);
    return json({ success: true });
  } catch (error) {
    if (error instanceof SettingsHttpError) return errorJson(error.code, error.status);
    return mapCloudError(error);
  }
}
