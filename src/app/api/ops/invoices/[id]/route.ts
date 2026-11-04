import { NextResponse } from "next/server";
import { requireAdmin, requireSuperAdmin } from "@/lib/auth";
import { fulfillInvoiceRequest, recordManualInvoiceEmailSent } from "@/lib/billing/invoice";
import { invoiceErrorResponse } from "@/lib/api";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;
  const { id } = await ctx.params;
  try {
    const body = (await req.json()) as {
      action?: "issue" | "reject" | "email_sent";
      invoiceNumber?: string;
      invoiceUrl?: string;
      adminNote?: string;
    };
    if (body.action === "email_sent") {
      const request = await recordManualInvoiceEmailSent(id, gate.admin.id);
      return NextResponse.json({ request, admin: gate.admin.username });
    }
    if (body.action !== "issue" && body.action !== "reject") {
      return NextResponse.json({ error: "action 须为 issue、reject 或 email_sent" }, { status: 400 });
    }
    // Issuing or rejecting an invoice commits tax-bearing, money-backed state.
    // Any active admin session could reach this branch before; require the
    // project's highest role instead. `email_sent` deliberately stays on the
    // ordinary admin gate: it only records an action an operator already took.
    const superGate = await requireSuperAdmin(req);
    if (superGate instanceof NextResponse) return superGate;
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
