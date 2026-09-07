import { createHash } from "crypto";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import * as XLSX from "xlsx";
import { prisma } from "@/lib/db";
import { ensureProductFts, normalizeCas, rebuildProductFts, resetProductFtsCache } from "@/lib/catalog-search";

export const MAX_CATALOG_IMPORT_ROWS = 20_000;
export const CATALOG_UPSERT_BATCH = 200;

export type CatalogRowInput = {
  sku: string;
  name: string;
  nameEn?: string;
  brand: string;
  cas?: string;
  purity?: string;
  spec?: string;
  packSize?: string;
  category?: string;
  priceYuan?: number;
  priceFen?: number;
  stock?: number;
  leadDays?: number;
  coldChain?: boolean;
  hazardous?: boolean;
  description?: string;
  compareGroup?: string;
};

export type CatalogImportResult = {
  upserted: number;
  skipped: number;
  truncated: boolean;
  source: string;
  brands: string[];
};

const HEADER_ALIASES: Record<string, string> = {
  品牌: "brand",
  brand: "brand",
  货号: "sku",
  sku: "sku",
  物料号: "sku",
  中文名称: "name",
  中文名: "name",
  产品名称: "name",
  name: "name",
  英文名称: "nameEn",
  英文名: "nameEn",
  nameen: "nameEn",
  cas编号: "cas",
  cas: "cas",
  "cas no": "cas",
  规格或纯度: "purity",
  纯度: "purity",
  包装: "packSize",
  规格: "spec",
  单位: "unit",
  现价: "priceYuan",
  价格: "priceYuan",
  单价: "priceYuan",
  price: "priceYuan",
  库存: "stock",
  stock: "stock",
  分类: "category",
  产品类别: "category2",
  运输条件: "shipping",
  管控信息: "control",
  储存条件: "storage",
  spu: "spu",
};

export function looksLikeCatalogHeader(header: string[]): boolean {
  const keys = new Set(header.map((h) => normalizeHeader(h)).filter(Boolean));
  const hasSku = keys.has("sku") || keys.has("货号");
  const mapped = header.map((h) => HEADER_ALIASES[normalizeHeader(h)]).filter(Boolean);
  return mapped.includes("sku") && (mapped.includes("priceYuan") || mapped.includes("name"));
}

function normalizeHeader(h: string) {
  return h.replace(/\s+/g, "").replace(/[:：]/g, "").toLowerCase();
}

function mapHeader(h: string): string | null {
  return HEADER_ALIASES[normalizeHeader(h)] ?? null;
}

function cellText(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return String(value).replace(/\r?\n/g, " ").trim();
}

export function parseStock(raw: string): number {
  const t = raw.replace(/,/g, "").trim();
  if (!t) return 0;
  if (/[＞>]/.test(t)) {
    const n = Number(t.replace(/[＞>\s]/g, ""));
    return Number.isFinite(n) ? Math.max(n, 10) : 10;
  }
  const n = Number(t);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

export function parseYuanToFen(raw: string | number): number {
  const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[,¥￥\s]/g, ""));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

export function makeCompareGroup(cas: string, packSize: string, purity: string, name: string) {
  const casKey = normalizeCas(cas);
  const pack = packSize.replace(/\s+/g, "").toLowerCase();
  const pur = purity.replace(/\s+/g, "").toLowerCase();
  if (casKey && /^\d/.test(casKey)) {
    return `${casKey}|${pack}|${pur}`.slice(0, 120);
  }
  const slug = name.replace(/\s+/g, "").slice(0, 40);
  return `${slug}|${pack}|${pur}`.slice(0, 120);
}

function looksCold(s: string) {
  return /冷链|冷藏|冷冻|干冰|2-8|2–8|2～8|-20|−20/.test(s);
}

function looksHazard(s: string) {
  return /危化|DG|易燃|腐蚀|管控/.test(s);
}

export function rowFromRecord(rec: Record<string, string>, fallbackBrand = ""): CatalogRowInput | null {
  const sku = (rec.sku || "").trim();
  const name = (rec.name || rec.nameEn || "").trim();
  if (!sku || !name) return null;
  const brand = (rec.brand || fallbackBrand || "未标注品牌").trim();
  const packSize = (rec.packSize || rec.spec || "").trim();
  const unit = (rec.unit || "").trim();
  const purity = (rec.purity || "").trim();
  const spec = [purity, packSize, unit].filter(Boolean).join(" / ") || packSize || "-";
  const cas = normalizeCas(rec.cas || "");
  const shipping = rec.shipping || "";
  const storage = rec.storage || "";
  const control = rec.control || "";
  const category = rec.category || rec.category2 || "试剂";
  const nameEn = (rec.nameEn || "").trim();
  return {
    sku,
    name,
    nameEn,
    brand,
    cas,
    purity,
    spec,
    packSize: packSize || unit,
    category,
    priceFen: parseYuanToFen(rec.priceYuan || "0"),
    stock: parseStock(rec.stock || "0"),
    leadDays: 3,
    coldChain: looksCold(`${shipping} ${storage}`),
    hazardous: looksHazard(`${shipping} ${control}`),
    description: [nameEn, category, shipping, storage, control].filter(Boolean).join(" · ").slice(0, 240),
    compareGroup: makeCompareGroup(cas, packSize || unit, purity, name),
  };
}

export function parseMarkdownCatalogTables(markdown: string, fallbackBrand = ""): CatalogRowInput[] {
  const lines = markdown.split("\n");
  const out: CatalogRowInput[] = [];
  let header: (string | null)[] | null = null;
  for (const line of lines) {
    if (!line.startsWith("|")) {
      header = null;
      continue;
    }
    const cells = line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());
    if (cells.every((c) => /^:?-{3,}:?$/.test(c))) continue;
    if (!header) {
      header = cells.map(mapHeader);
      continue;
    }
    const rec: Record<string, string> = {};
    header.forEach((key, i) => {
      if (key) rec[key] = cells[i] ?? "";
    });
    const row = rowFromRecord(rec, fallbackBrand);
    if (row) out.push(row);
  }
  return out;
}

export function tryParseExcelCatalog(buffer: Buffer, filename: string): CatalogRowInput[] | null {
  try {
    return parseExcelCatalog(buffer, filename);
  } catch {
    return null;
  }
}

export function parseExcelCatalog(buffer: Buffer, filename: string): CatalogRowInput[] {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error(`${filename} 没有工作表`);
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<(string | number | Date | null)[]>(sheet, {
    header: 1,
    defval: "",
    raw: false,
  });
  const nonempty = matrix.filter((row) => row.some((c) => cellText(c) !== ""));
  if (!nonempty.length) throw new Error(`${filename} 首个工作表为空`);
  const headerCells = nonempty[0].map((c) => cellText(c));
  if (!looksLikeCatalogHeader(headerCells)) {
    throw new Error(`${filename} 不像产品目录（需要「货号」和「现价/名称」列）`);
  }
  const keys = headerCells.map(mapHeader);
  const fallbackBrand = /阿拉丁|aladdin/i.test(filename + sheetName) ? "阿拉丁" : "";
  const out: CatalogRowInput[] = [];
  for (const raw of nonempty.slice(1)) {
    const rec: Record<string, string> = {};
    keys.forEach((key, i) => {
      if (key) rec[key] = cellText(raw[i]);
    });
    if (!rec.brand && fallbackBrand) rec.brand = fallbackBrand;
    const row = rowFromRecord(rec, fallbackBrand);
    if (row) out.push(row);
  }
  return out;
}

/** Stable id from brand+sku — 货号可跨品牌重复，不能只按 sku 生成 id。 */
function productIdForBrandSku(brand: string, sku: string) {
  const key = `${brand}|${sku}`;
  const safe = key.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 72);
  if (safe.length >= 4) return `cat-${safe}`;
  return `cat-${createHash("sha1").update(key).digest("hex").slice(0, 16)}`;
}

function brandSkuKey(brand: string, sku: string) {
  return `${brand}\0${sku}`;
}

export async function upsertCatalogRows(
  rows: CatalogRowInput[],
  source = "import",
): Promise<CatalogImportResult> {
  let skipped = 0;
  let truncated = false;
  let data = rows.filter((r) => r.sku && r.name);
  skipped += rows.length - data.length;
  if (data.length > MAX_CATALOG_IMPORT_ROWS) {
    data = data.slice(0, MAX_CATALOG_IMPORT_ROWS);
    truncated = true;
  }

  // 同表内按 brand+sku 去重；跨品牌同货号保留。对齐比价靠规范化 CAS，不靠货号。
  const seen = new Set<string>();
  const unique: CatalogRowInput[] = [];
  for (const r of data) {
    const key = brandSkuKey(r.brand, r.sku);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({
      ...r,
      cas: normalizeCas(r.cas || ""),
      compareGroup:
        r.compareGroup || makeCompareGroup(r.cas || "", r.packSize || "", r.purity || "", r.name),
    });
  }

  resetProductFtsCache();
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS product_ai`);
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS product_ad`);
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS product_au`);
  await ensureProductFts();

  for (let i = 0; i < unique.length; i += CATALOG_UPSERT_BATCH) {
    const batch = unique.slice(i, i + CATALOG_UPSERT_BATCH);
    await Promise.all(
      batch.map((r) => {
        const cas = normalizeCas(r.cas || "");
        const payload = {
          id: productIdForBrandSku(r.brand, r.sku),
          sku: r.sku,
          name: r.name,
          nameEn: r.nameEn || "",
          brand: r.brand,
          cas,
          purity: r.purity || "",
          spec: r.spec || r.packSize || "-",
          packSize: r.packSize || "",
          category: r.category || "试剂",
          compareGroup: r.compareGroup || makeCompareGroup(cas, r.packSize || "", r.purity || "", r.name),
          priceFen: r.priceFen ?? parseYuanToFen(r.priceYuan ?? 0),
          stock: r.stock ?? 0,
          leadDays: r.leadDays ?? 3,
          coldChain: r.coldChain ?? false,
          hazardous: r.hazardous ?? false,
          description: r.description || `${r.brand} ${r.name}`.trim(),
        };
        return prisma.product.upsert({
          where: { brand_sku: { brand: r.brand, sku: r.sku } },
          create: payload,
          update: {
            name: payload.name,
            nameEn: payload.nameEn,
            cas: payload.cas,
            purity: payload.purity,
            spec: payload.spec,
            packSize: payload.packSize,
            category: payload.category,
            compareGroup: payload.compareGroup,
            priceFen: payload.priceFen,
            stock: payload.stock,
            leadDays: payload.leadDays,
            coldChain: payload.coldChain,
            hazardous: payload.hazardous,
            description: payload.description,
          },
        });
      }),
    );
  }

  await ensureProductFts();
  try {
    await rebuildProductFts();
  } catch {
    resetProductFtsCache();
    await ensureProductFts();
  }

  const brands = [...new Set(unique.map((r) => r.brand))];
  return { upserted: unique.length, skipped, truncated, source, brands };
}

export function loadAladdinKnowledgeDumps(): CatalogRowInput[] {
  const dir = join(process.cwd(), "data/knowledge");
  const files = readdirSync(dir)
    .filter((f) => /^aladdin-sheet1-001-p\d+\.md$/i.test(f))
    .sort();
  const rows: CatalogRowInput[] = [];
  for (const file of files) {
    const body = readFileSync(join(dir, file), "utf8");
    rows.push(...parseMarkdownCatalogTables(body, "阿拉丁"));
  }
  return rows;
}

export async function importAladdinKnowledgeDumps() {
  const rows = loadAladdinKnowledgeDumps();
  if (!rows.length) {
    return { upserted: 0, skipped: 0, truncated: false, source: "aladdin-md", brands: [] as string[] };
  }
  return upsertCatalogRows(rows, "aladdin-sheet1-001.md");
}

export function catalogNoteMarkdown(result: CatalogImportResult) {
  return `# 商品目录导入记录

- 来源：${result.source}
- 已写入/更新：${result.upserted} 条（按 **品牌+货号** upsert；跨品牌对齐用 **CAS**）
- 跳过空行：${result.skipped}
- 品牌：${result.brands.join("、") || "—"}
${result.truncated ? `- 注意：超过 ${MAX_CATALOG_IMPORT_ROWS} 行已截断，百万级请走分片 xlsx/csv 导入目录索引，不要写入知识库。\n` : ""}
- 规则：品牌表按 CAS 导入与比价；货号仅品牌内标识，可跨品牌重复。无 CAS 的耗材走 compareGroup，禁止编造 CAS。
- 用途：仅作导入备忘。价格、库存、比价必须走商品目录检索，禁止把全量货盘贴进对话。
`;
}
