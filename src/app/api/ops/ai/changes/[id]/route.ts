import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/auth";
import { publicChange } from "@/lib/ops/ai-ops";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const { id } = await ctx.params;
  const row = await prisma.opsChangeRequest.findUnique({ where: { id } });
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ change: publicChange(row, { includeResult: true }) });
}
