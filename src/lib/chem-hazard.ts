/**
 * 中国官方化学品目录匹配（运营/合规 UX 辅助，非法律意见）。
 *
 * Matching rules:
 * 1. Normalize CAS（去空格、统一连字符、校验位数）；产品任一 CAS 对全部 listCode 匹配。
 * 2. 同一物质可命中多目录（如既危化又易制毒）。
 * 3. 展示严重度优先级：剧毒 / 特别管控 > 易制毒 / 易制爆 > 危化目录 > 仅 IECSC > 未知。
 * 4. `possiblyNewChemical`：仅当 IECSC 导入标记为 coverageComplete=true 且 CAS 已知但不在 IECSC 时置位；
 *    当前种子为子集（coverageComplete=false），故不主动标「新化学物质」，以免误报。
 */
import { prisma } from "@/lib/db";
import { normalizeCas } from "@/lib/catalog-search";

export const CHEM_LIST_CODES = ["JUDU", "TEGUAN", "YZD", "YZB", "WHP", "IECSC"] as const;
export type ChemListCode = (typeof CHEM_LIST_CODES)[number];

export const CHEM_LIST_LABELS: Record<ChemListCode, string> = {
  JUDU: "剧毒",
  TEGUAN: "特别管控",
  YZD: "易制毒",
  YZB: "易制爆",
  WHP: "危化目录",
  IECSC: "IECSC现有物质",
};

/** Display severity rank（越小越严重） */
export const CHEM_SEVERITY_RANK: Record<ChemListCode, number> = {
  JUDU: 1,
  TEGUAN: 1,
  YZD: 2,
  YZB: 2,
  WHP: 3,
  IECSC: 4,
};

export type ChemRiskTier =
  | "highly_controlled"
  | "controlled"
  | "hazardous"
  | "existing_only"
  | "unknown";

export type ChemMatchHit = {
  listCode: ChemListCode;
  label: string;
  nameZh: string;
  casNormalized: string;
  category: string;
  hazardClass: string;
  controlLevel: string;
  remark: string;
  version: string;
  source: string;
};

export type ChemHazardResult = {
  cas: string;
  nameQuery: string;
  matches: ChemMatchHit[];
  tags: string[];
  riskTier: ChemRiskTier;
  riskLabel: string;
  possiblyNewChemical: boolean;
  iecscCoverageComplete: boolean;
  disclaimer: string;
};

const DISCLAIMER =
  "目录匹配仅供运营与合规辅助，不构成法律意见；请以应急管理部、公安部、生态环境部等最新官方文本为准。";

let iecscCoverageCompleteCache: boolean | null = null;

async function isIecscCoverageComplete(): Promise<boolean> {
  if (iecscCoverageCompleteCache != null) return iecscCoverageCompleteCache;
  const row = await prisma.chemInventoryEntry.findFirst({
    where: { listCode: "IECSC" },
    select: { extraJson: true },
  });
  if (!row) {
    iecscCoverageCompleteCache = false;
    return false;
  }
  try {
    const extra = JSON.parse(row.extraJson || "{}") as { coverageComplete?: boolean };
    iecscCoverageCompleteCache = Boolean(extra.coverageComplete);
  } catch {
    iecscCoverageCompleteCache = false;
  }
  return iecscCoverageCompleteCache;
}

export function resetChemHazardCache() {
  iecscCoverageCompleteCache = null;
}

function tagForHit(h: ChemMatchHit): string {
  if (h.listCode === "YZD") {
    const lv = h.controlLevel || h.category.replace(/第|类/g, "") || "";
    if (lv.includes("1") || lv === "一") return "易制毒一类";
    if (lv.includes("2") || lv === "二") return "易制毒二类";
    if (lv.includes("3") || lv === "三") return "易制毒三类";
    return "易制毒";
  }
  return CHEM_LIST_LABELS[h.listCode];
}

function riskFromCodes(codes: Set<string>): { tier: ChemRiskTier; label: string } {
  if (codes.has("JUDU") || codes.has("TEGUAN")) {
    return { tier: "highly_controlled", label: "高管控（剧毒/特别管控）" };
  }
  if (codes.has("YZD") || codes.has("YZB")) {
    return { tier: "controlled", label: "管制（易制毒/易制爆）" };
  }
  if (codes.has("WHP")) {
    return { tier: "hazardous", label: "危险化学品" };
  }
  if (codes.has("IECSC")) {
    return { tier: "existing_only", label: "现有化学物质（未见管制命中）" };
  }
  return { tier: "unknown", label: "未命中已知目录" };
}

function mapRow(row: {
  listCode: string;
  nameZh: string;
  casNormalized: string;
  category: string;
  hazardClass: string;
  controlLevel: string;
  remark: string;
  version: string;
  source: string;
}): ChemMatchHit | null {
  if (!CHEM_LIST_CODES.includes(row.listCode as ChemListCode)) return null;
  const listCode = row.listCode as ChemListCode;
  return {
    listCode,
    label: CHEM_LIST_LABELS[listCode],
    nameZh: row.nameZh,
    casNormalized: row.casNormalized,
    category: row.category,
    hazardClass: row.hazardClass,
    controlLevel: row.controlLevel,
    remark: row.remark,
    version: row.version,
    source: row.source,
  };
}

/** Lookup by CAS（优先）and optional Chinese name aliases. */
export async function lookupChemHazard(opts: {
  cas?: string;
  name?: string;
}): Promise<ChemHazardResult> {
  const cas = normalizeCas(opts.cas || "");
  const nameQuery = String(opts.name || "").trim();
  const rows =
    cas || nameQuery
      ? await prisma.chemInventoryEntry.findMany({
          where: {
            OR: [
              ...(cas ? [{ casNormalized: cas }] : []),
              ...(nameQuery
                ? [
                    { nameZh: { contains: nameQuery } },
                    { nameAliases: { contains: nameQuery } },
                  ]
                : []),
            ],
          },
          take: 80,
        })
      : [];

  const hits: ChemMatchHit[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    // Prefer exact CAS match; for name-only, require alias/name exact-ish
    if (cas && row.casNormalized && row.casNormalized !== cas) continue;
    if (!cas && nameQuery) {
      const aliases = safeJsonArray(row.nameAliases);
      const names = [row.nameZh, ...aliases];
      const ok = names.some((n) => n === nameQuery || n.includes(nameQuery) || nameQuery.includes(n));
      if (!ok) continue;
    }
    const mapped = mapRow(row);
    if (!mapped) continue;
    const key = `${mapped.listCode}|${mapped.casNormalized}|${mapped.nameZh}|${mapped.controlLevel}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push(mapped);
  }

  hits.sort(
    (a, b) =>
      CHEM_SEVERITY_RANK[a.listCode] - CHEM_SEVERITY_RANK[b.listCode] ||
      a.listCode.localeCompare(b.listCode),
  );

  const codes = new Set(hits.map((h) => h.listCode));
  const tags: string[] = [];
  for (const h of hits) {
    const t = tagForHit(h);
    if (!tags.includes(t)) tags.push(t);
  }

  const coverage = await isIecscCoverageComplete();
  const inIecsc = codes.has("IECSC");
  const possiblyNewChemical = Boolean(cas) && coverage && !inIecsc;
  if (possiblyNewChemical && !tags.includes("可能新化学物质")) {
    tags.push("可能新化学物质");
  }

  const { tier, label } = riskFromCodes(codes);

  return {
    cas,
    nameQuery,
    matches: hits,
    tags,
    riskTier: tier,
    riskLabel: label,
    possiblyNewChemical,
    iecscCoverageComplete: coverage,
    disclaimer: DISCLAIMER,
  };
}

export async function lookupChemHazardBatch(cases: string[]): Promise<Map<string, ChemHazardResult>> {
  const map = new Map<string, ChemHazardResult>();
  const normalized = [...new Set(cases.map((c) => normalizeCas(c)).filter(Boolean))];
  await Promise.all(
    normalized.map(async (cas) => {
      map.set(cas, await lookupChemHazard({ cas }));
    }),
  );
  return map;
}

/** Compact tags for product / compare cards. */
export async function chemTagsForCas(cas: string): Promise<string[]> {
  const r = await lookupChemHazard({ cas });
  return r.tags.filter((t) => t !== "IECSC现有物质");
}

function safeJsonArray(raw: string): string[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

export async function chemInventoryStats() {
  const groups = await prisma.chemInventoryEntry.groupBy({
    by: ["listCode"],
    _count: { _all: true },
  });
  const byCode: Record<string, number> = {};
  for (const g of groups) byCode[g.listCode] = g._count._all;
  return {
    total: Object.values(byCode).reduce((a, b) => a + b, 0),
    byCode,
    labels: CHEM_LIST_LABELS,
    iecscCoverageComplete: await isIecscCoverageComplete(),
    disclaimer: DISCLAIMER,
  };
}
