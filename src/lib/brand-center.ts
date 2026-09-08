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
  /** Product.brand values that map to this whitelist brand. */
  catalogAliases: string[];
};

type BrandCenterFile = {
  source?: string;
  whitelistCount?: number;
  aliasNotes?: string;
  brands: BrandCenterEntry[];
};

let cached: BrandCenterEntry[] | null = null;
let cachedNotes: string | null = null;

function brandCenterPath() {
  return path.join(process.cwd(), "data", "brand-center.json");
}

export function loadBrandCenter(): BrandCenterEntry[] {
  if (cached) return cached;
  const file = brandCenterPath();
  if (!existsSync(file)) {
    cached = [];
    cachedNotes = "";
    return cached;
  }
  const raw = JSON.parse(readFileSync(file, "utf8")) as BrandCenterFile;
  cached = Array.isArray(raw.brands) ? raw.brands : [];
  cachedNotes = typeof raw.aliasNotes === "string" ? raw.aliasNotes : "";
  return cached;
}

export function getBrandAliasNotes(): string {
  loadBrandCenter();
  return cachedNotes || "";
}

/** Whitelist formal names only (品牌中心清单). */
export function listWhitelistBrandNames(center: BrandCenterEntry[] = loadBrandCenter()) {
  return center.map((e) => e.name);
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

function brandsLooselyMatch(a: string, b: string) {
  const na = normalizeBrandKey(a);
  const nb = normalizeBrandKey(b);
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}

/** Find 品牌中心 entry for a whitelist name or catalog alias. */
export function findBrandCenterEntry(
  brand: string,
  center: BrandCenterEntry[] = loadBrandCenter(),
): BrandCenterEntry | undefined {
  const selected = brand.trim();
  if (!selected) return undefined;
  return (
    center.find((e) => e.name === selected) ||
    center.find((e) => e.catalogAliases.includes(selected)) ||
    center.find((e) => brandsLooselyMatch(e.name, selected)) ||
    center.find((e) => e.catalogAliases.some((a) => brandsLooselyMatch(a, selected)))
  );
}

/** All Product.brand keys that belong to one whitelist brand (name + aliases). */
export function catalogKeysForWhitelistBrand(
  entry: BrandCenterEntry,
  catalogBrands?: string[],
): string[] {
  const keys = new Set<string>([entry.name, ...entry.catalogAliases]);
  if (catalogBrands?.length) {
    for (const b of catalogBrands) {
      if (keys.has(b)) continue;
      if (brandsLooselyMatch(b, entry.name)) {
        keys.add(b);
        continue;
      }
      if (entry.catalogAliases.some((a) => a === b || brandsLooselyMatch(a, b))) {
        keys.add(b);
      }
    }
  }
  return [...keys];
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
  if (exact.length) {
    const entry = findBrandCenterEntry(selected, center);
    if (entry) {
      const expanded = catalogBrands.filter((b) =>
        catalogKeysForWhitelistBrand(entry, catalogBrands).includes(b),
      );
      if (expanded.length) return [...new Set(expanded)];
    }
    return exact;
  }

  const entry = findBrandCenterEntry(selected, center);
  if (!entry) return [];

  const candidates = new Set(catalogKeysForWhitelistBrand(entry, catalogBrands));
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

/**
 * Brands shown in ops 品牌折扣 / chips: **whitelist only** (品牌中心正式名).
 * Catalog-only brands (科析、洁管…) are folded in via catalogAliases — they do not appear as chips.
 */
export function mergeBrandOptions(catalogBrands: string[], center: BrandCenterEntry[] = loadBrandCenter()) {
  const brands = center.map((e) => e.name);
  const meta = new Map<string, { suggestedDiscountPercent: number | null; fromCenter: boolean }>();
  for (const e of center) {
    meta.set(e.name, {
      suggestedDiscountPercent: e.suggestedDiscountPercent,
      fromCenter: true,
    });
  }
  // Touch catalogBrands so callers keep passing it (counts resolved via aliases elsewhere).
  void catalogBrands;
  return { brands, meta, centerCount: center.length };
}

export function getSuggestedDiscount(brand: string, center: BrandCenterEntry[] = loadBrandCenter()) {
  return findBrandCenterEntry(brand, center)?.suggestedDiscountPercent ?? null;
}

/** Map a Product.brand (or chip name) to whitelist formal name, if any. */
export function toWhitelistBrandName(
  brand: string,
  center: BrandCenterEntry[] = loadBrandCenter(),
): string | null {
  return findBrandCenterEntry(brand, center)?.name ?? null;
}
