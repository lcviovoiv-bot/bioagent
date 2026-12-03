import { NextResponse } from "next/server";

import { ProjectScopeError } from "@/lib/projects/access";
import { SettingsHttpError } from "@/lib/settings/http";
import { UploadError } from "@/lib/uploads/session";

export const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * 上传族的错误收敛：四个错误类 → HTTP。
 *
 * 只映射「预期内」的失败；其余（磁盘满、装配失败）交给调用方决定要不要
 * 500 —— 把它们也吞成 400 会让运维失去排查线索。
 */
export function uploadErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof UploadError) {
    return NextResponse.json({ error: error.message, code: error.message }, { status: error.status, headers: NO_STORE });
  }
  if (error instanceof ProjectScopeError) {
    return NextResponse.json({ error: error.code, code: error.code, message: error.message }, { status: error.status, headers: NO_STORE });
  }
  if (error instanceof SettingsHttpError) {
    return NextResponse.json({ error: error.code, code: error.code }, { status: error.status, headers: NO_STORE });
  }
  return null;
}

export function uploadJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}
