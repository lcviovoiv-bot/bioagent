import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { clampDiscountPercent, MAX_DISCOUNT_PERCENT, salePriceFen } from "@/lib/discount";
import { yuanLabel } from "@/lib/format";

export async function GET() {
  const products = await prisma.product.findMany({ orderBy: [{ brand: "asc" }, { name: "asc" }] });
  const brands = [...new Set(products.map((p) => p.brand))];
  return NextResponse.json({
    brands,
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
      return GET();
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
    return GET();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "保存失败" }, { status: 400 });
  }
}
