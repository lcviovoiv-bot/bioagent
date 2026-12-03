import { NextResponse } from "next/server";

import { errorJson, json } from "@/lib/cloud-storage/http";
import { buildAuthUrl } from "@/lib/cloud-storage/providers";
import { isCloudProvider } from "@/lib/cloud-storage/types";
import { requireLinkedUser } from "@/lib/control/session-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `GET /api/cloud-storage/{provider}/auth-url`（上游 `OT`）→ `{ auth_url }`。
 *
 * 未配置 OAuth 客户端时答 503 `provider_not_configured`：宁可明确不可用，
 * 也不生成一个点了会 404 的链接。`s3` 无 OAuth，走 `import-by-link`。
 */
export async function GET(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { provider } = await ctx.params;
  if (!isCloudProvider(provider)) return errorJson("unsupported_provider", 404);
  const built = buildAuthUrl({ req, userId, provider });
  if (!built) {
    return errorJson(provider === "s3" ? "provider_has_no_oauth" : "provider_not_configured", 503);
  }
  return json(built);
}
