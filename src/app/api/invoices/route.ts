import { NextResponse } from "next/server";
import { DEMO_USER_ID } from "@/lib/format";
import { applyInvoice, listInvoices } from "@/lib/tools";

export async function GET() {
  return NextResponse.json(await listInvoices(DEMO_USER_ID));
}

export async function POST(req: Request) {
  const body = await req.json();
  const inv = await applyInvoice(DEMO_USER_ID, {
    orderId: body.orderId,
    type: body.type === "special" ? "special" : "normal",
    email: body.email || "linyan@demo.edu.cn",
  });
  return NextResponse.json(inv);
}
