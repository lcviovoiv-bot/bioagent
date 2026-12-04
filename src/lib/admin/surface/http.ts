/**
 * 运营治理面（`/api/admin/*`）的共享 HTTP 约定。
 *
 * 上游 `/v2/admin/*` 是同一套 JSON 约定：成功直接返回资源对象，失败返回
 * `{ error: "<snake_case_code>" }` 并带语义化状态码。这里只做这一件事，
 * 避免 23 个路由各写一份 NextResponse 样板。
 */

import { NextResponse } from "next/server";

export function fail(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

export function ok(body: Record<string, unknown>, init?: ResponseInit) {
  return NextResponse.json(body, init);
}

export function queryOf(req: Request) {
  return new URL(req.url).searchParams;
}

/** 分页参数解析：limit 默认 50、上限 200；cursor 是不透明 offset 字符串。 */
export function readPage(req: Request): { limit: number; offset: number } {
  const q = queryOf(req);
  const rawLimit = Number(q.get("limit"));
  const rawOffset = Number(q.get("offset") ?? q.get("cursor") ?? "0");
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200) : 50;
  const offset = Number.isFinite(rawOffset) ? Math.max(Math.trunc(rawOffset), 0) : 0;
  return { limit, offset };
}

/** 只接受白名单字段；出现未知字段一律拒绝，避免“悄悄写进去”的隐式行为。 */
export function pickFields<T extends Record<string, unknown>>(
  input: Record<string, unknown>,
  allowed: readonly string[],
): { value: T; unsupported: string[] } {
  const unsupported = Object.keys(input).filter((key) => !allowed.includes(key));
  const value: Record<string, unknown> = {};
  for (const key of allowed) if (key in input) value[key] = input[key];
  return { value: value as T, unsupported };
}

export async function readJsonObject(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}
