import { prisma } from "@/lib/db";

export const CATALOG_SEARCH_LIMIT_MAX = 50;
export const CATALOG_SEARCH_LIMIT_DEFAULT = 20;
export const COMPARE_GROUP_LIMIT = 24;

type ProductRow = Awaited<ReturnType<typeof prisma.product.findMany>>[number];

let ftsReady: Promise<boolean> | null = null;

export function resetProductFtsCache() {
  ftsReady = null;
}

function clampLimit(limit?: number) {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return CATALOG_SEARCH_LIMIT_DEFAULT;
  return Math.min(CATALOG_SEARCH_LIMIT_MAX, Math.floor(n));
}

function escapeFtsToken(raw: string) {
  return `"${raw.replace(/"/g, '""').slice(0, 80)}"`;
}

/** Best-effort FTS5 query: quote tokens; CJK kept as substring (trigram) or AND of chars. */
export function buildFtsMatch(q: string): string {
  const parts = q
    .split(/[\s,，/+]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 1);
  const tokens = parts.length ? parts : [q.trim()];
  return tokens
    .map((t) => {
      if (/^[\u4e00-\u9fa5]{2,}$/.test(t) && t.length <= 12) {
        return escapeFtsToken(t);
      }
      return escapeFtsToken(t);
    })
    .join(" AND ");
}

export async function ensureProductFts(): Promise<boolean> {
  if (!ftsReady) {
    ftsReady = (async () => {
      try {
        await prisma.$executeRawUnsafe(`
          CREATE VIRTUAL TABLE IF NOT EXISTS product_fts USING fts5(
            id UNINDEXED,
            name,
            name_en,
            sku,
            cas,
            brand,
            spec,
            pack_size,
            tokenize = 'trigram'
          );
        `);
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS product_ai`);
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS product_ad`);
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS product_au`);
        const count = await prisma.product.count();
        const ftsCount = (await prisma.$queryRawUnsafe<{ n: bigint | number }[]>(
          `SELECT COUNT(*) AS n FROM product_fts`,
        )) as { n: bigint | number }[];
        const n = Number(ftsCount[0]?.n ?? 0);
        if (n !== count) {
          await rebuildProductFts();
        }
        return true;
      } catch (err) {
        console.warn("[catalog-search] FTS5 unavailable, falling back to LIKE", err);
        return false;
      }
    })();
  }
  return ftsReady;
}

export async function rebuildProductFts() {
  await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS product_fts`);
  await prisma.$executeRawUnsafe(`
    CREATE VIRTUAL TABLE product_fts USING fts5(
      id UNINDEXED,
      name,
      name_en,
      sku,
      cas,
      brand,
      spec,
      pack_size,
      tokenize = 'trigram'
    );
  `);
  await prisma.$executeRawUnsafe(`
    INSERT INTO product_fts(rowid, id, name, name_en, sku, cas, brand, spec, pack_size)
    SELECT rowid, id, name, nameEn, sku, cas, brand, spec, packSize FROM Product
  `);
}

export type SearchCatalogOpts = {
  brand?: string;
  limit?: number;
};

export async function searchProductsIndexed(q: string, opts: SearchCatalogOpts = {}): Promise<ProductRow[]> {
  const query = q.trim();
  const take = clampLimit(opts.limit);
  const brand = opts.brand?.trim();
  if (!query) {
    return prisma.product.findMany({
      where: brand ? { brand } : undefined,
      take,
      orderBy: { sku: "asc" },
    });
  }

  const exact = await prisma.product.findMany({
    where: {
      AND: [
        brand ? { brand } : {},
        { OR: [{ sku: query }, { cas: query }, { id: query }] },
      ],
    },
    take,
  });
  if (exact.length) return exact;

  const preferred = await prisma.product.findMany({
    where: {
      AND: [
        brand ? { brand } : {},
        { OR: [{ name: query }, { name: { startsWith: query } }] },
      ],
    },
    take,
    orderBy: { name: "asc" },
  });

  const ftsOk = await ensureProductFts();
  if (ftsOk) {
    try {
      const match = buildFtsMatch(query);
      const rows = brand
        ? await prisma.$queryRawUnsafe<{ id: string }[]>(
            `SELECT f.id AS id FROM product_fts f
             JOIN Product p ON p.id = f.id
             WHERE f MATCH ? AND p.brand = ?
             LIMIT ?`,
            match,
            brand,
            take,
          )
        : await prisma.$queryRawUnsafe<{ id: string }[]>(
            `SELECT id FROM product_fts WHERE product_fts MATCH ? LIMIT ?`,
            match,
            take,
          );
      const ids = rows.map((r) => r.id);
      if (ids.length || preferred.length) {
        const products = ids.length
          ? await prisma.product.findMany({ where: { id: { in: ids } } })
          : [];
        const order = new Map(ids.map((id, i) => [id, i]));
        const ranked = products.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
        return mergePreferred(preferred, ranked, take);
      }
    } catch (err) {
      console.warn("[catalog-search] FTS MATCH failed, LIKE fallback", err);
    }
  }

  return mergePreferred(preferred, await likeSearch(query, brand, take), take);
}

function mergePreferred(preferred: ProductRow[], rest: ProductRow[], take: number) {
  const map = new Map<string, ProductRow>();
  for (const p of [...preferred, ...rest]) map.set(p.id, p);
  return [...map.values()].slice(0, take);
}

function fieldOr(t: string) {
  return [
    { name: { contains: t } },
    { nameEn: { contains: t } },
    { sku: { contains: t } },
    { cas: { contains: t } },
    { brand: { contains: t } },
    { category: { contains: t } },
    { spec: { contains: t } },
    { packSize: { contains: t } },
    { description: { contains: t } },
  ];
}

async function likeSearch(query: string, brand: string | undefined, take: number) {
  let products = await prisma.product.findMany({
    where: {
      AND: [brand ? { brand } : {}, { OR: fieldOr(query) }],
    },
    take,
  });
  if (!products.length) {
    const tokens = query
      .split(/[\s,，/+]+/)
      .map((t) => t.replace(/级$/, ""))
      .filter((t) => t.length >= 2 && !/^\d+[lL毫升瓶支]?$/.test(t));
    if (tokens.length) {
      products = await prisma.product.findMany({
        where: {
          AND: [brand ? { brand } : {}, ...tokens.map((t) => ({ OR: fieldOr(t) }))],
        },
        take,
      });
    }
  }
  return products;
}

export async function fetchCompareGroup(seed: ProductRow, limit = COMPARE_GROUP_LIMIT) {
  const key = seed.compareGroup || seed.cas;
  if (!key) return [seed];
  const extra = await prisma.product.findMany({
    where: seed.compareGroup
      ? { compareGroup: seed.compareGroup }
      : { cas: seed.cas, packSize: seed.packSize },
    take: Math.min(limit, COMPARE_GROUP_LIMIT),
    orderBy: { priceFen: "asc" },
  });
  const map = new Map<string, ProductRow>();
  for (const p of [seed, ...extra]) map.set(p.id, p);
  return [...map.values()].slice(0, COMPARE_GROUP_LIMIT);
}
