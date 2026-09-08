import { NextResponse } from "next/server";
import { publicUser, resolveUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function GET(req: Request) {
  const userId = await resolveUserId(req, { fallbackDemo: false });
  if (!userId) {
    return NextResponse.json({ authenticated: false, user: null });
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    return NextResponse.json({ authenticated: false, user: null });
  }

  return NextResponse.json({
    authenticated: true,
    userId: user.id,
    user: publicUser(user),
  });
}
