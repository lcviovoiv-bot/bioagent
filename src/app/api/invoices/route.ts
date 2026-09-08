import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { applyInvoice, listInvoices, serializeInvoice } from "@/lib/tools";

export async function GET(req: Request) {
  const userId = await resolveUserId(req);
  if (!userId) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  return NextResponse.json(await listInvoices(userId));
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const userId = await resolveUserId(req, { bodyUserId: body.userId });
  if (!userId) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  try {
    const orderIds: string[] = Array.isArray(body.orderIds)
      ? body.orderIds.map(String)
      : body.orderId
        ? [String(body.orderId)]
        : [];
    if (!orderIds.length) {
      return NextResponse.json({ error: "请选择需开票的订单" }, { status: 400 });
    }
    const title = String(body.title || "").trim();
    const taxNo = String(body.taxNo || "").trim();
    if (!title) return NextResponse.json({ error: "请填写发票抬头" }, { status: 400 });
    if (!taxNo) return NextResponse.json({ error: "请填写企业税号" }, { status: 400 });

    const inv = await applyInvoice(userId, {
      orderIds,
      type: body.type === "special" ? "special" : "normal",
      email: body.email,
      title,
      taxNo,
      bankName: body.bankName,
      bankAccount: body.bankAccount,
      regAddress: body.regAddress,
      regPhone: body.regPhone,
      recipientName: body.recipientName,
      recipientAddress: body.recipientAddress,
      headerId: body.headerId,
      saveHeader: Boolean(body.saveHeader),
      setDefaultHeader: Boolean(body.setDefaultHeader || body.isDefault),
      status: body.status === "issued" ? "issued" : "pending",
    });
    return NextResponse.json(serializeInvoice(inv));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "开票失败" }, { status: 400 });
  }
}
