import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { productionDemoUser, productionReservedPhone, requireUserId, unauthorized } from "@/lib/auth";
import { controlProxyEnabled } from "@/lib/control/config";
import { callControl, passthrough, transportFailure } from "@/lib/control/proxy";

function profileFromMe(body: unknown): { phone: string; displayName: string } {
  if (!body || typeof body !== "object") return { phone: "", displayName: "" };
  const user = (body as { user?: { phone?: unknown; displayName?: unknown } }).user;
  const phone = typeof user?.phone === "string" ? user.phone : "";
  const displayName = typeof user?.displayName === "string" ? user.displayName.trim() : "";
  return { phone, displayName };
}

/**
 * Local row for a Go session phone. Does not copy the Go password hash or wallet.
 * An existing Prisma user with that phone is reused as-is.
 */
export async function upsertPrismaUserByPhone(phone: string, displayName: string): Promise<string> {
  const existing = await prisma.user.findFirst({ where: { phone }, select: { id: true } });
  if (existing) return existing.id;
  const id = `go_${phone}`;
  const nickname = (displayName || "用户").slice(0, 40);
  try {
    await prisma.user.create({
      data: { id, phone, nickname, orgName: "", passwordHash: "" },
    });
    return id;
  } catch {
    const again = await prisma.user.findFirst({ where: { phone }, select: { id: true } });
    if (again) return again.id;
    throw new Error("control_user_link_failed");
  }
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
    const phone = profileFromMe(up.json).phone;
    if (!phone || productionReservedPhone(phone)) return null;
    const user = await prisma.user.findFirst({ where: { phone }, select: { id: true } });
    return user && !productionDemoUser({ id: user.id, phone }) ? user.id : null;
  } catch {
    return null;
  }
}

/**
 * Caller for chat, lock, files, and plan approve.
 * Proxy off: Prisma session. Proxy on: Prisma session, or a Go `/v1/me` phone
 * upserted into Prisma with an empty password and no wallet row.
 */
export async function requireLinkedUser(req: Request): Promise<string | NextResponse> {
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
  const { phone, displayName } = profileFromMe(up.json);
  if (!phone || productionReservedPhone(phone)) return unauthorized();
  try {
    const id = await upsertPrismaUserByPhone(phone, displayName);
    return productionDemoUser({ id, phone }) ? unauthorized() : id;
  } catch {
    return NextResponse.json({ error: "control_user_lookup_failed" }, { status: 503 });
  }
}

/** Plan approve uses the same phone link as chat and lock. */
export async function requirePlanUser(req: Request): Promise<string | NextResponse> {
  return requireLinkedUser(req);
}
