import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { applyInvoice, listInvoices } from "@/lib/tools";

export async function GET(req: Request) {
  const userId = (await resolveUserId(req))!;
  return NextResponse.json(await listInvoices(userId));
}

export async function POST(req: Request) {
  const body = await req.json();
  const userId = (await resolveUserId(req, { bodyUserId: body.userId }))!;
  const inv = await applyInvoice(userId, {
    orderId: body.orderId,
    type: body.type === "special" ? "special" : "normal",
    email: body.email || "linyan@demo.edu.cn",
  });
  return NextResponse.json(inv);
}
