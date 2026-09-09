import { prisma } from "@/lib/db";
import {
  catalogKeysForWhitelistBrand,
  findBrandCenterEntry,
  loadBrandCenter,
  listWhitelistBrandNames,
  normalizeBrandKey,
} from "@/lib/brand-center";

export const BRAND_TABLE_LIMIT_DEFAULT = 80;
export const BRAND_TABLE_LIMIT_MAX = 100;

function clampBrandLimit(limit?: number) {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return BRAND_TABLE_LIMIT_DEFAULT;
  return Math.min(BRAND_TABLE_LIMIT_MAX, Math.floor(n));
}

function brandChipMatchesQuery(
  brand: string,
  aliases: string[],
  q: string,
): boolean {
  const raw = q.trim();
  if (!raw) return true;
  const hay = [brand, ...aliases];
  const lower = raw.toLowerCase();
  if (hay.some((h) => h.toLowerCase().includes(lower))) return true;
  const nq = normalizeBrandKey(raw);
  if (!nq) return false;
  return hay.some((h) => {
    const nh = normalizeBrandKey(h);
    return nh.includes(nq) || nq.includes(nh);
  });
}

/**
 * Brand chips for ops 数据库：试剂耗材 — whitelist formal names only,
 * with counts rolled up from Product.brand aliases (e.g. 国药集团 → 国药试剂).
 * Optional `q` filters by formal name or catalog alias (search-first UX).
 */
export async function listCatalogBrands(opts?: { q?: string }) {
  const center = loadBrandCenter();
  const groups = await prisma.product.groupBy({
    by: ["brand"],
    _count: { _all: true },
    orderBy: { _count: { brand: "desc" } },
  });
  const catalogBrands = groups.map((g) => g.brand);
  const countByCatalog = new Map(groups.map((g) => [g.brand, g._count._all]));

  let chips = center.map((entry) => {
    const keys = catalogKeysForWhitelistBrand(entry, catalogBrands);
    let count = 0;
    for (const k of keys) count += countByCatalog.get(k) ?? 0;
    return {
      brand: entry.name,
      count,
      aliases: entry.catalogAliases ?? [],
    };
  });

  const q = (opts?.q || "").trim();
  if (q) {
    chips = chips.filter((c) => brandChipMatchesQuery(c.brand, c.aliases, q));
  }

  // Prefer brands that have catalog rows; keep zero-count whitelist brands at the end.
  chips.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.brand.localeCompare(b.brand, "zh-CN");
  });
  return chips;
}

/** Resolve whitelist chip name → Product.brand IN (…) for table queries. */
export function resolveBrandFilterValues(brand: string): string[] {
  const center = loadBrandCenter();
  const entry = findBrandCenterEntry(brand, center);
  if (!entry) {
    // Unknown brand: only exact match (should not appear as chip after whitelist).
    return brand.trim() ? [brand.trim()] : [];
  }
  return catalogKeysForWhitelistBrand(entry);
}

/**
 * Paginated product rows for one whitelist brand (ops HTML table).
 * Search is brand-scoped LIKE on sku/name/cas/nameEn — safe for 5k Aladdin SKUs.
 * Brand filter expands aliases (阿拉丁化学试剂网 → also 阿拉丁).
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

  const brandValues = resolveBrandFilterValues(brand);
  const brandWhere =
    brandValues.length === 1 ? { brand: brandValues[0] } : { brand: { in: brandValues } };

  const where = q
    ? {
        AND: [
          brandWhere,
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
    : brandWhere;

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

export { listWhitelistBrandNames };
