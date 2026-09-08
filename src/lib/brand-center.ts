import { readFileSync, existsSync } from "fs";
import path from "path";

export type BrandCenterEntry = {
  name: string;
  costDiscountNote: string;
  minSellNote: string;
  suggestedDiscountPercent: number | null;
  website: string;
  freightNote: string;
  supplier: string;
  catalogAliases: string[];
};

type BrandCenterFile = {
  source?: string;
  brands: BrandCenterEntry[];
};

let cached: BrandCenterEntry[] | null = null;

function brandCenterPath() {
  return path.join(process.cwd(), "data", "brand-center.json");
}

export function loadBrandCenter(): BrandCenterEntry[] {
  if (cached) return cached;
  const file = brandCenterPath();
  if (!existsSync(file)) {
    cached = [];
    return cached;
  }
  const raw = JSON.parse(readFileSync(file, "utf8")) as BrandCenterFile;
  cached = Array.isArray(raw.brands) ? raw.brands : [];
  return cached;
}

/** Normalize for loose matching: strip spaces/punct, lowercase latin. */
export function normalizeBrandKey(name: string) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[（(].*?[）)]/g, "")
    .replace(/试剂(网|官网|集团)?/g, "")
    .replace(/化学试剂网|生物科技有限公司|科技有限公司|有限公司/g, "")
    .replace(/[\s\-_.·・，,：:]/g, "")
    .replace(/\//g, "");
}

/**
 * Resolve which catalog Product.brand values should receive a brand-level discount.
 * Prefer exact catalog matches, then aliases from 品牌中心, then normalized contains.
 */
export function resolveCatalogBrandsForDiscount(
  selectedBrand: string,
  catalogBrands: string[],
  center: BrandCenterEntry[] = loadBrandCenter(),
): string[] {
  const selected = selectedBrand.trim();
  if (!selected) return [];

  const exact = catalogBrands.filter((b) => b === selected);
  if (exact.length) return exact;

  const entry =
    center.find((e) => e.name === selected) ||
    center.find((e) => e.catalogAliases.includes(selected)) ||
    center.find((e) => normalizeBrandKey(e.name) === normalizeBrandKey(selected));

  const candidates = new Set<string>();
  if (entry) {
    for (const a of entry.catalogAliases) candidates.add(a);
    candidates.add(entry.name);
  }
  candidates.add(selected);

  const matched = catalogBrands.filter((b) => {
    if (candidates.has(b)) return true;
    const nb = normalizeBrandKey(b);
    for (const c of candidates) {
      const nc = normalizeBrandKey(c);
      if (!nc || !nb) continue;
      if (nb === nc || nb.includes(nc) || nc.includes(nb)) return true;
    }
    return false;
  });

  return matched.length ? [...new Set(matched)] : [];
}

/** Brands shown in ops: catalog brands ∪ 品牌中心, catalog names win when aliased. */
export function mergeBrandOptions(catalogBrands: string[], center: BrandCenterEntry[] = loadBrandCenter()) {
  const byKey = new Map<string, string>();
  for (const b of catalogBrands) {
    byKey.set(normalizeBrandKey(b) || b, b);
  }
  const extras: { name: string; suggestedDiscountPercent: number | null; productCountHint: string }[] = [];
  for (const e of center) {
    const key = normalizeBrandKey(e.name) || e.name;
    const catalogHit =
      catalogBrands.find((b) => e.catalogAliases.includes(b)) ||
      catalogBrands.find((b) => {
        const nb = normalizeBrandKey(b);
        return nb && (nb === key || nb.includes(key) || key.includes(nb));
      });
    if (catalogHit) {
      byKey.set(normalizeBrandKey(catalogHit) || catalogHit, catalogHit);
    } else if (!byKey.has(key)) {
      extras.push({
        name: e.name,
        suggestedDiscountPercent: e.suggestedDiscountPercent,
        productCountHint: "目录暂无商品",
      });
      byKey.set(key, e.name);
    }
  }

  const names = [...new Set([...catalogBrands, ...extras.map((e) => e.name)])].sort((a, b) =>
    a.localeCompare(b, "zh-CN"),
  );

  const meta = new Map<string, { suggestedDiscountPercent: number | null; fromCenter: boolean }>();
  for (const e of center) {
    const resolved =
      catalogBrands.find((b) => b === e.name || e.catalogAliases.includes(b)) ||
      catalogBrands.find((b) => {
        const nb = normalizeBrandKey(b);
        const ne = normalizeBrandKey(e.name);
        return nb && ne && (nb === ne || nb.includes(ne) || ne.includes(nb));
      }) ||
      e.name;
    meta.set(resolved, {
      suggestedDiscountPercent: e.suggestedDiscountPercent,
      fromCenter: true,
    });
  }

  return { brands: names, meta, centerCount: center.length };
}

export function getSuggestedDiscount(brand: string, center: BrandCenterEntry[] = loadBrandCenter()) {
  const entry =
    center.find((e) => e.name === brand) ||
    center.find((e) => e.catalogAliases.includes(brand)) ||
    center.find((e) => {
      const nb = normalizeBrandKey(brand);
      const ne = normalizeBrandKey(e.name);
      return nb && ne && (nb === ne || nb.includes(ne) || ne.includes(nb));
    });
  return entry?.suggestedDiscountPercent ?? null;
}
