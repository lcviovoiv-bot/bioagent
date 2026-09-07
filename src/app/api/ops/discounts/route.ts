import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { clampDiscountPercent, MAX_DISCOUNT_PERCENT, salePriceFen } from "@/lib/discount";
import { yuanLabel } from "@/lib/format";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const brand = url.searchParams.get("brand")?.trim() || undefined;
  const q = url.searchParams.get("q")?.trim() || undefined;
  const take = Math.min(80, Math.max(1, Number(url.searchParams.get("limit") || 40)));
  const total = await prisma.product.count({ where: brand ? { brand } : {} });
  const products = q
    ? (await (await import("@/lib/tools")).searchCatalog(q, { brand, limit: take })).products
    : await prisma.product.findMany({
        where: brand ? { brand } : undefined,
        orderBy: [{ brand: "asc" }, { name: "asc" }],
        take,
      });
  const brands = [...new Set((await prisma.product.findMany({ select: { brand: true }, distinct: ["brand"] })).map((p) => p.brand))];
  return NextResponse.json({
    brands,
    total,
    truncated: total > products.length,
    products: products.map((p) => {
      const discountPercent = clampDiscountPercent(p.discountPercent);
      const saleFen = salePriceFen(p.priceFen, discountPercent);
      return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        brand: p.brand,
        spec: p.spec,
        discountPercent,
        originalPrice: yuanLabel(p.priceFen),
        originalPriceFen: p.priceFen,
        salePrice: yuanLabel(saleFen),
        salePriceFen: saleFen,
      };
    }),
  });
}

export async function PATCH(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是有效 JSON" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "请提交折扣数据" }, { status: 400 });
  }
  const data = body as {
    items?: { id?: string; discountPercent?: unknown }[];
    brand?: string;
    discountPercent?: unknown;
  };

  try {
    if (typeof data.brand === "string" && data.brand.trim() && data.discountPercent !== undefined) {
      const brand = data.brand.trim();
      const discountPercent = clampDiscountPercent(data.discountPercent);
      const result = await prisma.product.updateMany({
        where: { brand },
        data: { discountPercent },
      });
      if (!result.count) {
        return NextResponse.json({ error: `没有找到品牌「${brand}」的商品` }, { status: 400 });
      }
      return GET(req);
    }

    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) {
      return NextResponse.json({ error: "没有可保存的折扣项" }, { status: 400 });
    }

    for (const item of items) {
      if (!item?.id) {
        return NextResponse.json({ error: "折扣项缺少商品编号" }, { status: 400 });
      }
      const raw = item.discountPercent;
      if (raw === undefined || raw === null || raw === "") {
        return NextResponse.json({ error: "请填写折扣百分比" }, { status: 400 });
      }
      const n = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > MAX_DISCOUNT_PERCENT) {
        return NextResponse.json({ error: `折扣须为 0–${MAX_DISCOUNT_PERCENT} 的整数` }, { status: 400 });
      }
      const exists = await prisma.product.findUnique({ where: { id: item.id } });
      if (!exists) {
        return NextResponse.json({ error: `未找到商品 ${item.id}` }, { status: 400 });
      }
      await prisma.product.update({
        where: { id: item.id },
        data: { discountPercent: clampDiscountPercent(n) },
      });
    }
    return GET(req);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "保存失败" }, { status: 400 });
  }
}
