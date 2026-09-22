import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { upsertInvoiceProfile } from "@/lib/billing/invoice";
import { invoiceErrorResponse } from "@/lib/api";

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    const body = await req.json();
    const profile = await upsertInvoiceProfile(userId, body);
    return NextResponse.json({ profile });
  } catch (e) {
    return invoiceErrorResponse(e);
  }
}
