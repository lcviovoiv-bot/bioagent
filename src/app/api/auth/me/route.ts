import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { attachSessionCookies, issueToken, publicUser, requireUserId, unauthorized } from "@/lib/auth";

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return NextResponse.json({ error: "not found" }, { status: 404 });
  const wallet = await prisma.userWallet.findUnique({ where: { userId } });
  const res = NextResponse.json({ user: publicUser(user), wallet });
  attachSessionCookies(res, user.id, issueToken(user.id));
  return res;
}
