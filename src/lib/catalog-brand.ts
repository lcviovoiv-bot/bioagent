import { prisma } from "@/lib/db";

export const BRAND_TABLE_LIMIT_DEFAULT = 80;
export const BRAND_TABLE_LIMIT_MAX = 100;

function clampBrandLimit(limit?: number) {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return BRAND_TABLE_LIMIT_DEFAULT;
  return Math.min(BRAND_TABLE_LIMIT_MAX, Math.floor(n));
}

/** Brand chips for ops 数据库：试剂耗材 — Product.brand with counts. */
export async function listCatalogBrands() {
  const groups = await prisma.product.groupBy({
    by: ["brand"],
    _count: { _all: true },
    orderBy: { _count: { brand: "desc" } },
  });
  return groups.map((g) => ({ brand: g.brand, count: g._count._all }));
}

/**
 * Paginated product rows for one brand (ops HTML table).
 * Search is brand-scoped LIKE on sku/name/cas/nameEn — safe for 5k Aladdin SKUs.
 */
export async function listBrandProducts(opts: {
  brand: string;
  q?: string;
  page?: number;
  limit?: number;
}) {
  const brand = opts.brand.trim();
  const take = clampBrandLimit(opts.limit);
  const page = Math.max(1, Math.floor(Number(opts.page) || 1));
  const skip = (page - 1) * take;
  const q = (opts.q || "").trim();

  if (!brand) {
    return { total: 0, page, limit: take, products: [] as Awaited<ReturnType<typeof prisma.product.findMany>> };
  }

  const where = q
    ? {
        AND: [
          { brand },
          {
            OR: [
              { sku: { contains: q } },
              { name: { contains: q } },
              { nameEn: { contains: q } },
              { cas: { contains: q } },
              { packSize: { contains: q } },
              { purity: { contains: q } },
            ],
          },
        ],
      }
    : { brand };

  const [total, products] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      orderBy: [{ sku: "asc" }, { packSize: "asc" }],
      skip,
      take,
    }),
  ]);

  return { total, page, limit: take, products };
}
