import { NextResponse } from "next/server";

import { BucketError } from "./bucket";
import { CloudImportError } from "./imports";

export const NO_STORE = { "Cache-Control": "private, no-store" } as const;

export function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export function errorJson(code: string, status: number): NextResponse {
  return json({ error: code }, status);
}

/** 把三个领域的错误类收敛成同一套 HTTP 语义，路由里只写业务分支。 */
export function mapCloudError(error: unknown): NextResponse {
  if (error instanceof CloudImportError) return errorJson(error.code, error.status);
  if (error instanceof BucketError) return errorJson(error.code, error.status);
  const status = (error as { status?: unknown })?.status;
  const code = (error as { code?: unknown })?.code;
  if (typeof status === "number" && typeof code === "string") return errorJson(code, status);
  return errorJson("cloud_storage_unavailable", 503);
}
