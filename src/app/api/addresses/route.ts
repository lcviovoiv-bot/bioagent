import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { deleteAddress, listAddresses, upsertAddress } from "@/lib/tools";

export async function GET(req: Request) {
  const userId = (await resolveUserId(req))!;
  return NextResponse.json(await listAddresses(userId));
}

export async function POST(req: Request) {
  const body = await req.json();
  const userId = (await resolveUserId(req, { bodyUserId: body.userId }))!;
  const addr = await upsertAddress(userId, body);
  return NextResponse.json(addr);
}

export async function DELETE(req: Request) {
  const url = new URL(req.url);
  const idFromQuery = url.searchParams.get("id") || "";
  const body = await req.json().catch(() => ({}));
  const addressId = idFromQuery || String(body.id || "");
  const userId = await resolveUserId(req, { bodyUserId: body.userId });
  if (!userId) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  if (!addressId) return NextResponse.json({ error: "缺少地址 id" }, { status: 400 });
  try {
    return NextResponse.json(await deleteAddress(userId, addressId));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "删除失败" }, { status: 400 });
  }
}
