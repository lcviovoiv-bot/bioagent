import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { mapCloudError, json } from "@/lib/cloud-storage/http";
import { listConnections } from "@/lib/cloud-storage/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `GET /api/cloud-storage/connections`（上游 `b6`）。
 *
 * 返回**固定 4 条**（google_drive / dropbox / box / s3），未连接的那条也在
 * 列表里：前端的 provider Tab 是照着这个列表渲染的，少一条等于少一个入口。
 * 字段只有 `provider / connected / account_email`。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    return json(await listConnections(userId));
  } catch (error) {
    return mapCloudError(error);
  }
}
