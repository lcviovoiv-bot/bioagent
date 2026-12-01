import { NextResponse } from "next/server";

import { listBucket } from "@/lib/cloud-storage/bucket";
import { errorJson, json, mapCloudError } from "@/lib/cloud-storage/http";
import { requireLinkedUser } from "@/lib/control/session-user";
import { capabilityAllowed, capabilityDeniedBody } from "@/lib/runtime/capability-gate";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `POST /api/cloud-storage/list-s3-bucket`（上游 `F8`）。
 *
 * 与上游的差异只有一条、但很关键：**服务端强制分页**。`max_keys` 被夹在
 * `[1, 1000]`、默认 200，响应带 `next_token`；上游默认 5 万条一次拉满。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  if (!capabilityAllowed("cloudStorage")) {
    return NextResponse.json(capabilityDeniedBody("cloudStorage"), { status: 503 });
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 16 * 1024);
    const listing = await listBucket({
      url: typeof body.url === "string" ? body.url : "",
      max_keys: body.max_keys,
      prefix: body.prefix,
      continuation_token: body.continuation_token,
    });
    return json(listing);
  } catch (error) {
    if (error instanceof SettingsHttpError) return errorJson(error.code, error.status);
    return mapCloudError(error);
  }
}
