import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth";
import { listReferenceInventory } from "@/lib/references/registry";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;
  const inventory = await listReferenceInventory();
  return NextResponse.json({ ...inventory, admin: gate.admin.username });
}
