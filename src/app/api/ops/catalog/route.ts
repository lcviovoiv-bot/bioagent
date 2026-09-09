import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { listBrandProducts, listCatalogBrands } from "@/lib/catalog-brand";
import { searchCatalog, serializeProduct } from "@/lib/tools";

export async function GET(req: Request) {
  const url = new URL(req.url);

  if (url.searchParams.get("brands") === "1") {
    const brandQ = url.searchParams.get("q")?.trim() || undefined;
    const brands = await listCatalogBrands({ q: brandQ });
    const total = brands.reduce((n, b) => n + b.count, 0);
    return NextResponse.json({ total, brands, q: brandQ || "" });
  }

  const brand = url.searchParams.get("brand")?.trim() || undefined;
  const q = url.searchParams.get("q") || "";
  const pageRaw = url.searchParams.get("page");
  const wantsTable = Boolean(brand) || pageRaw != null || url.searchParams.get("table") === "1";

  if (wantsTable && brand) {
    const page = Number(pageRaw || 1);
    const limit = Number(url.searchParams.get("limit") || 80);
    const data = await listBrandProducts({ brand, q, page, limit });
    return NextResponse.json({
      brand,
      q,
      total: data.total,
      page: data.page,
      limit: data.limit,
      pageCount: Math.max(1, Math.ceil(data.total / data.limit)),
      products: data.products.map(serializeProduct),
    });
  }

  const limit = Number(url.searchParams.get("limit") || 20);
  const [total, found] = await Promise.all([
    prisma.product.count(),
    searchCatalog(q, { brand, limit }),
  ]);
  return NextResponse.json({
    total,
    limit: Math.min(50, Number.isFinite(limit) ? limit : 20),
    products: found.products.map(serializeProduct),
  });
}
