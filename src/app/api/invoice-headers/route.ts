import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import {
  deleteInvoiceHeader,
  listInvoiceHeaders,
  setDefaultInvoiceHeader,
  upsertInvoiceHeader,
} from "@/lib/tools";

export async function GET(req: Request) {
  const userId = (await resolveUserId(req))!;
  return NextResponse.json(await listInvoiceHeaders(userId));
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const userId = (await resolveUserId(req, { bodyUserId: body.userId }))!;
  try {
    if (body.action === "setDefault" && body.id) {
      const row = await setDefaultInvoiceHeader(userId, String(body.id));
      return NextResponse.json(row);
    }
    const row = await upsertInvoiceHeader(userId, {
      id: body.id,
      title: body.title || "",
      taxNo: body.taxNo || "",
      bankName: body.bankName,
      bankAccount: body.bankAccount,
      regAddress: body.regAddress,
      regPhone: body.regPhone,
      recipientName: body.recipientName,
      recipientAddress: body.recipientAddress,
      email: body.email,
      isDefault: Boolean(body.isDefault),
    });
    return NextResponse.json(row);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "保存失败" }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get("id") || "";
  const body = await req.json().catch(() => ({}));
  const headerId = id || String(body.id || "");
  const userId = (await resolveUserId(req, { bodyUserId: body.userId }))!;
  if (!headerId) return NextResponse.json({ error: "缺少抬头 id" }, { status: 400 });
  try {
    return NextResponse.json(await deleteInvoiceHeader(userId, headerId));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "删除失败" }, { status: 400 });
  }
}
