import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { fulfillInvoiceRequest } from "@/lib/billing/invoice";
import { invoiceErrorResponse } from "@/lib/api";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;
  const { id } = await ctx.params;
  try {
    const body = (await req.json()) as {
      action?: "issue" | "reject";
      invoiceNumber?: string;
      invoiceUrl?: string;
      adminNote?: string;
    };
    if (body.action !== "issue" && body.action !== "reject") {
      return NextResponse.json({ error: "action 须为 issue 或 reject" }, { status: 400 });
    }
    const request = await fulfillInvoiceRequest({
      requestId: id,
      action: body.action,
      invoiceNumber: body.invoiceNumber,
      invoiceUrl: body.invoiceUrl,
      adminNote: body.adminNote,
    });
    return NextResponse.json({ request, admin: gate.admin.username });
  } catch (e) {
    return invoiceErrorResponse(e);
  }
}
