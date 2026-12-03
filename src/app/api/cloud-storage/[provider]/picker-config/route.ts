import { NextResponse } from "next/server";

import { errorJson, json } from "@/lib/cloud-storage/http";
import { pickerConfigFor } from "@/lib/cloud-storage/providers";
import { readConnection } from "@/lib/cloud-storage/store";
import { isCloudProvider } from "@/lib/cloud-storage/types";
import { requireLinkedUser } from "@/lib/control/session-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `GET /api/cloud-storage/{provider}/picker-config`（上游 `n`）。
 *
 * 上游字段是从 Picker 初始化代码反推的（`access_token` 必填，
 * `google_developer_key` / `google_app_id` / `dropbox_app_key` 可选），
 * 这里连同顺序一起照抄。没有连接就没有 `access_token` → 409，而不是回一个
 * 空 token 让 Picker 在浏览器里 401。
 */
export async function GET(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { provider } = await ctx.params;
  if (!isCloudProvider(provider)) return errorJson("unsupported_provider", 404);
  if (provider === "s3") return errorJson("provider_has_no_picker", 400);
  const connection = await readConnection(userId, provider);
  if (!connection) return errorJson("provider_not_connected", 409);
  return json(pickerConfigFor(provider, connection.accessToken));
}
