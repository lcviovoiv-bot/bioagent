import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";
import { controlProxyEnabled } from "@/lib/control/config";
import { callControl, passthrough, transportFailure } from "@/lib/control/proxy";

function phoneFromMe(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const user = (body as { user?: { phone?: unknown } }).user;
  return typeof user?.phone === "string" ? user.phone : "";
}

/**
 * Prisma user for a request. A Next session wins. When the proxy is on and the
 * cookie was issued by Go, map `/v1/me` phone onto the Prisma user with that phone.
 * Missing rows and lookup failures return null so job routes can fall through to Go.
 */
export async function localUserIdForRequest(req: Request): Promise<string | null> {
  try {
    const local = await requireUserId(req);
    if (local) return local;
  } catch {
    return null;
  }
  if (!controlProxyEnabled()) return null;
  try {
    const up = await callControl(req, "/v1/me", { method: "GET" });
    if (up.kind !== "http" || up.status !== 200) return null;
    const phone = phoneFromMe(up.json);
    if (!phone) return null;
    const user = await prisma.user.findFirst({ where: { phone }, select: { id: true } });
    return user?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Plan approve caller. Proxy off: Prisma session. Proxy on: Prisma session, or
 * the Go session's phone when that phone exists locally. A Go phone with no
 * Prisma user is a 409, not a silent Go-only job.
 */
export async function requirePlanUser(req: Request): Promise<string | NextResponse> {
  let local: string | null = null;
  try {
    local = await requireUserId(req);
  } catch {
    return NextResponse.json({ error: "control_user_lookup_failed" }, { status: 503 });
  }
  if (local) return local;
  if (!controlProxyEnabled()) return unauthorized();

  const up = await callControl(req, "/v1/me", { method: "GET" });
  if (up.kind !== "http") return transportFailure(up) ?? unauthorized();
  if (up.status === 401) return unauthorized();
  if (up.status < 200 || up.status >= 300) return passthrough(up);
  const phone = phoneFromMe(up.json);
  if (!phone) return unauthorized();
  try {
    const user = await prisma.user.findFirst({ where: { phone }, select: { id: true } });
    if (!user) {
      return NextResponse.json(
        {
          error: "control_user_missing",
          phone,
          message: "控制面会话对应的手机号在本地用户表中不存在。请用同一演示账号播种 Prisma 与 Go 后再登录。",
        },
        { status: 409 },
      );
    }
    return user.id;
  } catch {
    return NextResponse.json({ error: "control_user_lookup_failed" }, { status: 503 });
  }
}
