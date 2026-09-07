import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { searchCatalog, serializeProduct } from "@/lib/tools";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams.get("q") || "";
  const brand = url.searchParams.get("brand") || undefined;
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
