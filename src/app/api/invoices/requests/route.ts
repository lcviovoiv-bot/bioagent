import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { submitInvoiceRequest } from "@/lib/billing/invoice";
import { invoiceErrorResponse } from "@/lib/api";

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    const body = (await req.json()) as {
      profileId?: string;
      userNote?: string;
      items?: { rechargeOrderId: string; amountFen: number }[];
    };
    if (!body.profileId) return NextResponse.json({ error: "请选择开票信息" }, { status: 400 });
    const request = await submitInvoiceRequest({
      userId,
      profileId: body.profileId,
      items: body.items || [],
      userNote: body.userNote,
    });
    return NextResponse.json({ request });
  } catch (e) {
    return invoiceErrorResponse(e);
  }
}
