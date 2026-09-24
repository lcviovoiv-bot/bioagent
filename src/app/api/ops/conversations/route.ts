import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listOpsConversations } from "@/lib/ops/conversations";

export const runtime = "nodejs";

/** Admin-only read view of user ⇄ 智生 conversations. Never mutates anything. */
export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const q = url.searchParams.get("q") || undefined;
  const take = Number(url.searchParams.get("take") || "40");
  const skip = Number(url.searchParams.get("skip") || "0");

  const { conversations, total } = await listOpsConversations({
    q,
    take: Number.isFinite(take) ? take : 40,
    skip: Number.isFinite(skip) ? skip : 0,
  });

  return NextResponse.json({
    conversations,
    total,
    admin: gate.admin.username,
  });
}
