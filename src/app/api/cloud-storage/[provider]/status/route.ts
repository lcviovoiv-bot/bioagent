import { NextResponse } from "next/server";

import { errorJson, json, mapCloudError } from "@/lib/cloud-storage/http";
import { readConnection } from "@/lib/cloud-storage/store";
import { isCloudProvider } from "@/lib/cloud-storage/types";
import { requireLinkedUser } from "@/lib/control/session-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `GET /api/cloud-storage/{provider}/status`（上游 `HF`）→ `{ connected }`。
 *
 * **只有 `connected: boolean`，没有 `requires_reauthorization`。** 上游在云
 * 存储域从未出现该字段（INV-03 §E1-2：56 个 chunk 里仅 1 次命中，且属 MCP
 * 域）。轮询判据也只有三元组：`connected===true` / 120s 超时 / popup 关闭。
 * 引入第三个状态会让前端三态判断失效。
 */
export async function GET(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { provider } = await ctx.params;
  if (!isCloudProvider(provider)) return errorJson("unsupported_provider", 404);
  try {
    const connection = await readConnection(userId, provider);
    return json({
      provider,
      connected: Boolean(connection),
      account_email: connection?.accountEmail ?? "",
    });
  } catch (error) {
    return mapCloudError(error);
  }
}
