import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { listAddresses, upsertAddress } from "@/lib/tools";

export async function GET(req: Request) {
  const userId = (await resolveUserId(req))!;
  return NextResponse.json(await listAddresses(userId));
}

export async function POST(req: Request) {
  const body = await req.json();
  const userId = (await resolveUserId(req, { bodyUserId: body.userId }))!;
  const addr = await upsertAddress(userId, body);
  return NextResponse.json(addr);
}
