import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/auth";
import { publicChange } from "@/lib/ops/ai-ops";

export async function GET(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const status = url.searchParams.get("status") || "";
  const track = url.searchParams.get("track") || "";
  const take = Math.min(Number(url.searchParams.get("take") || 40), 100);

  const rows = await prisma.opsChangeRequest.findMany({
    where: {
      ...(status ? { status } : {}),
      ...(track ? { track } : {}),
    },
    orderBy: { createdAt: "desc" },
    take,
  });

  return NextResponse.json({
    changes: rows.map((r) => publicChange(r)),
    admin: gate.admin.username,
  });
}
