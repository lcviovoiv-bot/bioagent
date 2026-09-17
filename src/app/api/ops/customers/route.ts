import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listCustomers } from "@/lib/ops/customers";

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const q = url.searchParams.get("q") || undefined;
  const take = Number(url.searchParams.get("take") || "30");
  const skip = Number(url.searchParams.get("skip") || "0");

  const { users, total } = await listCustomers({
    q,
    take: Number.isFinite(take) ? take : 30,
    skip: Number.isFinite(skip) ? skip : 0,
  });

  return NextResponse.json({
    users,
    total,
    admin: gate.admin.username,
  });
}
