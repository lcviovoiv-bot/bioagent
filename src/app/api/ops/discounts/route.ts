import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { clampDiscountPercent, MAX_DISCOUNT_PERCENT, salePriceFen } from "@/lib/discount";
import { yuanLabel } from "@/lib/format";
import {
  catalogKeysForWhitelistBrand,
  findBrandCenterEntry,
  getSuggestedDiscount,
  loadBrandCenter,
  mergeBrandOptions,
  resolveCatalogBrandsForDiscount,
} from "@/lib/brand-center";
import { requireOpsWrite } from "@/lib/ops-auth";

async function discountPayload(req: Request, extra?: { updated?: number; appliedBrands?: string[] }) {
  const url = new URL(req.url);
  const brand = url.searchParams.get("brand")?.trim() || undefined;
  const q = url.searchParams.get("q")?.trim() || undefined;
  // Search-first UX: default top 20 hits; never auto-dump dozens of SKUs without q.
  const take = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") || 20)));

  const catalogBrandRows = await prisma.product.findMany({
    select: { brand: true },
    distinct: ["brand"],
  });
  const catalogBrands = catalogBrandRows.map((p) => p.brand);
  const center = loadBrandCenter();
  const { brands, meta, centerCount } = mergeBrandOptions(catalogBrands, center);

  const resolvedBrands =
    brand && brand !== "全部品牌"
      ? resolveCatalogBrandsForDiscount(brand, catalogBrands, center)
      : undefined;

  const where =
    resolvedBrands && resolvedBrands.length > 0
      ? { brand: { in: resolvedBrands } }
      : brand && brand !== "全部品牌"
        ? { brand }
        : undefined;

  const [total, discountedCount] = await Promise.all([
    prisma.product.count({ where: where ?? {} }),
    prisma.product.count({
      where: { ...(where ?? {}), discountPercent: { gt: 0 } },
    }),
  ]);

  type ProductRow = Awaited<ReturnType<typeof prisma.product.findMany>>[number];
  let products: ProductRow[] = [];
  if (q) {
    const { searchCatalog } = await import("@/lib/tools");
    if (resolvedBrands && resolvedBrands.length > 1) {
      const allow = new Set(resolvedBrands);
      const hits = (
        await searchCatalog(q, { limit: Math.min(200, take * 5) })
      ).products;
      products = hits.filter((p) => allow.has(p.brand)).slice(0, take);
    } else {
      products = (
        await searchCatalog(q, {
          brand: resolvedBrands?.[0] || (brand !== "全部品牌" ? brand : undefined),
          limit: take,
        })
      ).products;
    }
  }

  const brandStats = await prisma.product.groupBy({
    by: ["brand"],
    _count: { _all: true },
    _avg: { discountPercent: true },
  });
  const statsByCatalog = Object.fromEntries(
    brandStats.map((s) => [
      s.brand,
      {
        productCount: s._count._all,
        avgDiscountPercent: Math.round(s._avg.discountPercent ?? 0),
        weight: s._count._all,
      },
    ]),
  );

  function rolledStats(whitelistName: string) {
    const entry = findBrandCenterEntry(whitelistName, center);
    const keys = entry
      ? catalogKeysForWhitelistBrand(entry, catalogBrands)
      : [whitelistName];
    let productCount = 0;
    let weighted = 0;
    let weight = 0;
    for (const k of keys) {
      const s = statsByCatalog[k];
      if (!s) continue;
      productCount += s.productCount;
      weighted += s.avgDiscountPercent * s.weight;
      weight += s.weight;
    }
    return {
      productCount,
      avgDiscountPercent: weight ? Math.round(weighted / weight) : 0,
    };
  }

  return NextResponse.json({
    brands,
    centerCount,
    brandMeta: Object.fromEntries(
      brands.map((b) => {
        const rolled = rolledStats(b);
        return [
          b,
          {
            suggestedDiscountPercent: meta.get(b)?.suggestedDiscountPercent ?? getSuggestedDiscount(b),
            fromCenter: Boolean(meta.get(b)?.fromCenter),
            productCount: rolled.productCount,
            avgDiscountPercent: rolled.avgDiscountPercent,
          },
        ];
      }),
    ),
    total,
    discountedCount,
    truncated: Boolean(q) && total > products.length,
    updated: extra?.updated,
    appliedBrands: extra?.appliedBrands,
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

export async function GET(req: Request) {
  return discountPayload(req);
}

export async function PATCH(req: Request) {
  const auth = await requireOpsWrite(req, "discounts");
  if ("error" in auth) return auth.error;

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
      const catalogBrands = (
        await prisma.product.findMany({ select: { brand: true }, distinct: ["brand"] })
      ).map((p) => p.brand);
      const appliedBrands = resolveCatalogBrandsForDiscount(brand, catalogBrands, loadBrandCenter());
      if (!appliedBrands.length) {
        return NextResponse.json(
          { error: `没有找到品牌「${brand}」对应的目录商品（可先在商品目录导入该品牌 SKU）` },
          { status: 400 },
        );
      }
      const result = await prisma.product.updateMany({
        where: { brand: { in: appliedBrands } },
        data: { discountPercent },
      });
      if (!result.count) {
        return NextResponse.json({ error: `没有找到品牌「${brand}」的商品` }, { status: 400 });
      }
      const url = new URL(req.url);
      // Prefer whitelist brand for meta; do not dump SKU list after brand apply.
      url.searchParams.set("brand", brand);
      url.searchParams.delete("q");
      return discountPayload(new Request(url), {
        updated: result.count,
        appliedBrands,
      });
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
    // Preserve caller's q/brand so search hits refresh after PATCH items.
    return discountPayload(req, { updated: items.length });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "保存失败" }, { status: 400 });
  }
}
