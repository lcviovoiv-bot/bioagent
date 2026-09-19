import { NextResponse } from "next/server";
import { OPS_CLI_TOKEN_HEADER, revokeOpsCliSessionToken } from "@/lib/auth";

export async function POST(req: Request) {
  const token = req.headers.get(OPS_CLI_TOKEN_HEADER)?.trim() || "";
  await revokeOpsCliSessionToken(token || null);
  return NextResponse.json({ ok: true });
}
