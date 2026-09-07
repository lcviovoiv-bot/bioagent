import { NextResponse } from "next/server";
import { DEMO_USER_ID } from "@/lib/format";
import { listAddresses, upsertAddress } from "@/lib/tools";

export async function GET() {
  return NextResponse.json(await listAddresses(DEMO_USER_ID));
}

export async function POST(req: Request) {
  const body = await req.json();
  const addr = await upsertAddress(DEMO_USER_ID, body);
  return NextResponse.json(addr);
}
