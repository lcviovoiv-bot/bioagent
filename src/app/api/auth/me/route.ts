import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { publicUser, requireUserId, unauthorized } from "@/lib/auth";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyAuthMe } from "@/lib/control/handlers";

export async function GET(req: Request) {
  if (controlProxyEnabled()) return proxyAuthMe(req);
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return NextResponse.json({ error: "not found" }, { status: 404 });
  const wallet = await prisma.userWallet.findUnique({ where: { userId } });
  return NextResponse.json({ user: publicUser(user), wallet });
}
