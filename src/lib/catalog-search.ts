import { prisma } from "@/lib/db";

export const CATALOG_SEARCH_LIMIT_MAX = 50;
export const CATALOG_SEARCH_LIMIT_DEFAULT = 20;
export const COMPARE_GROUP_LIMIT = 24;
export const COMPARE_CAS_FETCH_LIMIT = 80;

const CAS_SHAPE = /^(\d{2,7})-(\d{2})-(\d)$/;

/** Normalize CAS; empty / placeholder values stay empty — never invent a CAS. */
export function normalizeCas(raw: string): string {
  const s = String(raw || "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/[–—−]/g, "-");
  if (!s || s === "-" || s === "/" || s === "—" || s === "无" || /^n\/?a$/i.test(s)) return "";
  const m = s.match(CAS_SHAPE);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

export function extractCas(text: string): string | null {
  const m = String(text || "").match(/\b\d{2,7}-\d{2}-\d\b/);
  return m ? normalizeCas(m[0]) || null : null;
}

export function normalizePack(raw: string): string {
  return String(raw || "")
    .replace(/\s+/g, "")
    .toLowerCase()
    .replace(/毫升/g, "ml")
    .replace(/升/g, "l")
    .replace(/千克/g, "kg")
    .replace(/毫克/g, "mg")
    .replace(/克/g, "g")
    .replace(/[/／]?(瓶|支|盒|袋|桶)$/g, "");
}

export function preferNameHits<T extends { name: string; nameEn?: string }>(products: T[], query: string): T[] {
  const q = query.replace(/\s+/g, "").toLowerCase();
  if (q.length < 2) return products;
  const tight = products.filter((p) => {
    const n = `${p.name}${p.nameEn || ""}`.replace(/\s+/g, "").toLowerCase();
    return n.includes(q);
  });
  return tight.length ? tight : products;
}

export function uniqueNormalizedCas<T extends { cas?: string }>(rows: T[]): string[] {
  const set = new Set<string>();
  for (const r of rows) {
    const c = normalizeCas(r.cas || "");
    if (c) set.add(c);
  }
  return [...set];
}

/** Apples-to-apples key: CAS + pack when CAS exists; else compareGroup (耗材). */
export function packCompareKey(p: {
  cas: string;
  packSize: string;
  spec: string;
  compareGroup: string;
  name: string;
}) {
  const cas = normalizeCas(p.cas);
  if (cas) {
    const pack = normalizePack(p.packSize) || normalizePack(p.spec);
    return pack ? `${cas}|${pack}` : cas;
  }
  if (p.compareGroup) return `g:${p.compareGroup}`;
  return `n:${p.name}`;
}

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

  const casExact = normalizeCas(query);
  const exact = await prisma.product.findMany({
    where: {
      AND: [
        brand ? { brand } : {},
        {
          OR: [
            { sku: query },
            { id: query },
            ...(casExact ? [{ cas: casExact }] : []),
          ],
        },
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

export async function fetchProductsByCas(cas: string, limit = COMPARE_CAS_FETCH_LIMIT): Promise<ProductRow[]> {
  const key = normalizeCas(cas);
  if (!key) return [];
  const take = Math.min(Math.max(1, limit), COMPARE_CAS_FETCH_LIMIT);
  return prisma.product.findMany({
    where: { cas: key },
    take,
    orderBy: { priceFen: "asc" },
  });
}

export async function fetchCompareGroup(seed: ProductRow, limit = COMPARE_GROUP_LIMIT) {
  const cas = normalizeCas(seed.cas);
  if (cas) {
    const byCas = await fetchProductsByCas(cas, COMPARE_CAS_FETCH_LIMIT);
    if (byCas.length) return byCas;
  }
  if (seed.compareGroup) {
    const extra = await prisma.product.findMany({
      where: { compareGroup: seed.compareGroup },
      take: Math.min(limit, COMPARE_GROUP_LIMIT),
      orderBy: { priceFen: "asc" },
    });
    const map = new Map<string, ProductRow>();
    for (const p of [seed, ...extra]) map.set(p.id, p);
    return [...map.values()].slice(0, COMPARE_GROUP_LIMIT);
  }
  return [seed];
}
