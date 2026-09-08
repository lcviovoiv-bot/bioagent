import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { serializeResultZipMeta } from "@/lib/intake/result-zip";
import { confirmReceive, getOrder, mockPay, serializeOrder } from "@/lib/tools";

async function withResultZip(order: NonNullable<Awaited<ReturnType<typeof getOrder>>>) {
  const base = serializeOrder(order as never);
  if (!order.quoteId || (order.kind !== "test" && order.kind !== "mixed")) {
    return { ...base, resultZip: null as null };
  }
  const session = await prisma.intakeSession.findFirst({
    where: { quoteId: order.quoteId, resultZipPath: { not: "" } },
    orderBy: { resultZipUploadedAt: "desc" },
  });
  const meta = session ? serializeResultZipMeta(session) : null;
  return {
    ...base,
    resultZip: meta
      ? {
          name: meta.name,
          uploadedAt: meta.uploadedAt,
          downloadUrl: `/api/orders/${order.id}/result-zip`,
        }
      : null,
  };
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const userId = (await resolveUserId(req))!;
  const o = await getOrder(userId, id);
  if (!o) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json(await withResultZip(o));
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json()) as { action?: string; method?: string; userId?: string };
  const userId = (await resolveUserId(req, { bodyUserId: body.userId }))!;
  if (body.action === "pay") {
    const o = await mockPay(userId, id, body.method === "transfer" ? "transfer" : "wechat");
    const full = await getOrder(userId, o.id);
    return NextResponse.json(await withResultZip(full!));
  }
  if (body.action === "confirm") {
    await confirmReceive(userId, id);
    const full = await getOrder(userId, id);
    return NextResponse.json(await withResultZip(full!));
  }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
