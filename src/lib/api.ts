import { NextResponse } from "next/server";
import { InvoiceError } from "@/lib/billing/invoice-rules";

export function invoiceErrorResponse(e: unknown) {
  if (e instanceof InvoiceError) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }
  return NextResponse.json({ error: e instanceof Error ? e.message : "请求失败" }, { status: 400 });
}
