import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { publicUser, resolveUserId } from "@/lib/auth";

export async function GET(req: Request) {
  const userId = await resolveUserId(req, { fallbackDemo: false });
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return NextResponse.json({ error: "not found" }, { status: 404 });
  const wallet = await prisma.userWallet.findUnique({ where: { userId } });
  return NextResponse.json({ user: publicUser(user), wallet });
}
