import { NextResponse } from "next/server";
import { requireOpsCliSuper } from "@/lib/auth";

export async function GET(req: Request) {
  const gate = await requireOpsCliSuper(req);
  if (gate instanceof NextResponse) return gate;
  return NextResponse.json({
    username: gate.admin.username,
    role: gate.admin.role,
    expiresAt: gate.admin.expiresAt.toISOString(),
    channel: "ops-cli",
  });
}
