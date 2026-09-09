import { salePriceFen } from "@/lib/discount";
import { freightDetail, freightFor, quoteTotals } from "@/lib/freight";
import { yuanLabel } from "@/lib/format";
import {
  extractCas,
  fetchCompareGroup,
  fetchProductsByCas,
  normalizeCas,
  normalizePack,
  packCompareKey,
  preferNameHits,
  uniqueNormalizedCas,
} from "@/lib/catalog-search";
import { createOrUpdateQuote, searchCatalog, serializeProduct, serializeQuote } from "@/lib/tools";

type CatalogProduct = Awaited<ReturnType<typeof searchCatalog>>["products"][number];

export type CompareNeed = { query: string; quantity: number };

const STOP =
  /请|帮我|一下|看看|给我|想买|需要|比价|比较价格|比较一下|比较|哪个便宜|最便宜|最优组合|最优价|多品牌|品牌对照|对照/g;

export function parseCompareNeeds(q: string): CompareNeed[] {
  const s = q.replace(STOP, " ").replace(/\s+/g, " ").trim();
  const parts = s
    .split(/\s*(?:、|，|,|；|;|\+|／|\/|和|与|以及|还有)\s*/)
    .map((x) => x.trim())
    .filter((x) => x.length >= 2)
    .filter((x) => !/检测|委托|测试服务|水质重金属|ICP|HPLC 定量|寄样/.test(x) || /乙腈|甲醇|试剂|耗材|枪头|色谱柱|血清|培养基/.test(x));
  const qtyLead = /^(\d+)\s*(瓶|支|箱|个|项|份|盒)/;
  const qtyTail = /(\d+)\s*(瓶|支|箱|个|项|份|盒)/;
  const out: CompareNeed[] = [];
  for (const part of parts) {
    const lead = part.match(qtyLead);
    const tail = part.match(qtyTail);
    const quantity = lead ? Number(lead[1]) : tail ? Number(tail[1]) : 1;
    const text = part.replace(qtyLead, "").replace(qtyTail, "").replace(/的?报价|多少钱|询价/g, "").trim();
    if (text.length >= 2) out.push({ query: text, quantity: Math.max(1, quantity) });
  }
  return out.length ? out : [{ query: q.replace(STOP, " ").trim() || q, quantity: 1 }];
}

export type CompareOption = {
  product: ReturnType<typeof serializeProduct>;
  quantity: number;
  unitPrice: string;
  originalUnitPrice: string;
  amount: string;
  originalAmount: string;
  discountPercent: number;
  aloneFreight: string;
  aloneTotal: string;
  aloneTotalFen: number;
  recommended: boolean;
};

export type RelatedPack = {
  packSize: string;
  spec: string;
  cas: string;
  brandCount: number;
  skuCount: number;
  cheapest: string;
};

/** One pack/spec price card: cheapest (or in-stock) brand for cas+packSize. */
export type PackSpecCard = {
  packSize: string;
  spec: string;
  cas: string;
  title: string;
  groupKey: string;
  brandCount: number;
  skuCount: number;
  quantity: number;
  option: CompareOption;
  options: CompareOption[];
};

export type CompareGroupResult = {
  query: string;
  quantity: number;
  title: string;
  groupKey: string;
  cas: string;
  packSize: string;
  ambiguous: boolean;
  /** True when query already pinned a pack; brand table is primary. */
  packFocused: boolean;
  recommendedId: string | null;
  options: CompareOption[];
  related: RelatedPack[];
  /** All cas+packSize buckets as first-class price cards. */
  packGroups: PackSpecCard[];
  /** Official chem-list tags for this CAS（危化/易制毒…） */
  chemTags?: string[];
  chemRiskLabel?: string;
};

export type CompareResult = Awaited<ReturnType<typeof wrapGroups>>;

function landedAlone(p: { priceFen: number; quantity: number; coldChain: boolean; hazardous: boolean }) {
  const subtotalFen = p.priceFen * p.quantity;
  const freightFen = freightFor([{ kind: "product", coldChain: p.coldChain, hazardous: p.hazardous }]);
  return quoteTotals(subtotalFen, freightFen);
}

function saleFenOf(p: { priceFen: number; discountPercent: number }) {
  return salePriceFen(p.priceFen, p.discountPercent);
}

function mapOption(p: CatalogProduct, quantity: number, recId: string | null): CompareOption {
  const saleFen = saleFenOf(p);
  const totals = landedAlone({
    priceFen: saleFen,
    quantity,
    coldChain: p.coldChain,
    hazardous: p.hazardous,
  });
  const product = serializeProduct(p);
  return {
    product,
    quantity,
    unitPrice: yuanLabel(saleFen),
    originalUnitPrice: yuanLabel(p.priceFen),
    amount: yuanLabel(saleFen * quantity),
    originalAmount: yuanLabel(p.priceFen * quantity),
    discountPercent: product.discountPercent,
    aloneFreight: yuanLabel(totals.freightFen),
    aloneTotal: yuanLabel(totals.totalFen),
    aloneTotalFen: totals.totalFen,
    recommended: recId === p.id,
  };
}

function relatedFromOthers(others: CatalogProduct[], cas: string): RelatedPack[] {
  const byPack = new Map<string, CatalogProduct[]>();
  for (const p of others) {
    const k = packCompareKey(p);
    const arr = byPack.get(k) || [];
    arr.push(p);
    byPack.set(k, arr);
  }
  return [...byPack.entries()]
    .map(([, list]) => {
      const cheapest = [...list].sort((a, b) => saleFenOf(a) - saleFenOf(b))[0];
      return {
        packSize: cheapest.packSize || cheapest.spec,
        spec: cheapest.spec,
        cas,
        brandCount: new Set(list.map((x) => x.brand)).size,
        skuCount: list.length,
        cheapest: yuanLabel(saleFenOf(cheapest)),
      };
    })
    .slice(0, 8);
}

function packVolumeScore(pack: string): number {
  const n = normalizePack(pack);
  const multi = n.match(/^(\d+)[x×](\d+(?:\.\d+)?)(ml|l|g|kg|mg)/);
  if (multi) {
    const unit = multi[3];
    const one = Number(multi[2]) * (unit === "l" ? 1000 : unit === "kg" ? 1000 : unit === "mg" ? 0.001 : 1);
    return Number(multi[1]) * one;
  }
  const m = n.match(/(\d+(?:\.\d+)?)(ml|l|g|kg|mg)/);
  if (!m) return Number.POSITIVE_INFINITY;
  const v = Number(m[1]);
  const u = m[2];
  if (u === "l") return v * 1000;
  if (u === "kg") return v * 1000;
  if (u === "mg") return v * 0.001;
  return v;
}

function buildPackGroups(
  pool: CatalogProduct[],
  need: CompareNeed,
  cas: string,
  title: string,
): PackSpecCard[] {
  if (!pool.length) return [];
  const buckets = new Map<string, CatalogProduct[]>();
  for (const p of pool) {
    const k = packCompareKey(p);
    const arr = buckets.get(k) || [];
    arr.push(p);
    buckets.set(k, arr);
  }
  return [...buckets.entries()]
    .map(([groupKey, list]) => {
      const sorted = [...list].sort((a, b) => saleFenOf(a) - saleFenOf(b));
      const rec = sorted.find((p) => p.stock > 0) ?? sorted[0];
      const recId = rec?.id ?? null;
      const options = sorted.map((p) => mapOption(p, need.quantity, recId));
      const option = options.find((o) => o.recommended) ?? options[0];
      return {
        packSize: rec?.packSize || rec?.spec || "",
        spec: rec?.spec || "",
        cas,
        title: rec?.name || title,
        groupKey,
        brandCount: new Set(list.map((x) => x.brand)).size,
        skuCount: list.length,
        quantity: need.quantity,
        option,
        options,
      };
    })
    .filter((g) => Boolean(g.option))
    .sort((a, b) => {
      const va = packVolumeScore(a.packSize || a.spec);
      const vb = packVolumeScore(b.packSize || b.spec);
      if (va !== vb) return va - vb;
      return a.option.aloneTotalFen - b.option.aloneTotalFen;
    })
    .slice(0, 16);
}

function packHintFromQuery(query: string): string {
  const m = query.match(/(\d+(?:\.\d+)?\s*(?:ml|mL|ML|L|l|g|kg|mg|毫升|升|克))/);
  return m?.[1] || "";
}

function pickPrimaryPool(
  all: CatalogProduct[],
  hint?: { packSize?: string; spec?: string; query?: string },
) {
  if (!all.length) return { primary: [] as CatalogProduct[], related: [] as CatalogProduct[] };
  const buckets = new Map<string, CatalogProduct[]>();
  for (const p of all) {
    const k = packCompareKey(p);
    const arr = buckets.get(k) || [];
    arr.push(p);
    buckets.set(k, arr);
  }
  const cas = normalizeCas(all[0].cas);
  const hintPack = hint?.packSize || hint?.spec || packHintFromQuery(hint?.query || "");
  let primaryKey = "";
  if (cas && hintPack) {
    const dummy = packCompareKey({
      cas,
      packSize: hint?.packSize || hintPack,
      spec: hint?.spec || hintPack,
      compareGroup: "",
      name: "",
    });
    if (buckets.has(dummy)) primaryKey = dummy;
    else {
      const n = hintPack.replace(/\s+/g, "").toLowerCase();
      primaryKey =
        [...buckets.keys()].find((k) => k.includes(n) || k.endsWith(`|${n.replace(/毫升/g, "ml")}`)) || "";
    }
  }
  if (!primaryKey) {
    const ranked = [...buckets.entries()].sort((a, b) => {
      const brandsA = new Set(a[1].map((p) => p.brand)).size;
      const brandsB = new Set(b[1].map((p) => p.brand)).size;
      if (brandsB !== brandsA) return brandsB - brandsA;
      return b[1].length - a[1].length;
    });
    primaryKey = ranked[0]?.[0] || "";
  }
  const primary = buckets.get(primaryKey) || all;
  const related = all.filter((p) => packCompareKey(p) !== primaryKey);
  return { primary, related };
}

function assembleOneGroup(
  need: CompareNeed,
  pool: CatalogProduct[],
  hint?: { packSize?: string; spec?: string; query?: string; ambiguous?: boolean },
): CompareGroupResult {
  if (!pool.length) {
    return {
      query: need.query,
      quantity: need.quantity,
      title: need.query,
      groupKey: "",
      cas: "",
      packSize: "",
      ambiguous: Boolean(hint?.ambiguous),
      packFocused: false,
      recommendedId: null,
      options: [],
      related: [],
      packGroups: [],
    };
  }
  const cas = uniqueNormalizedCas(pool)[0] || "";
  const queryPackHint = packHintFromQuery(hint?.query || need.query);
  const packFocused = Boolean(queryPackHint);
  const { primary, related } = cas
    ? pickPrimaryPool(pool, { packSize: hint?.packSize, spec: hint?.spec, query: hint?.query || need.query })
    : { primary: pool, related: [] as CatalogProduct[] };
  const sorted = [...primary].sort((a, b) => saleFenOf(a) - saleFenOf(b));
  const rec = sorted.find((p) => p.stock > 0) ?? sorted[0];
  const recId = rec?.id ?? null;
  const title = rec?.name || need.query;
  const packGroups = cas
    ? buildPackGroups(pool, need, cas, title)
    : buildPackGroups(primary, need, "", title);
  return {
    query: need.query,
    quantity: need.quantity,
    title,
    groupKey: rec ? packCompareKey(rec) : cas,
    cas,
    packSize: rec?.packSize || rec?.spec || "",
    ambiguous: Boolean(hint?.ambiguous),
    packFocused,
    recommendedId: recId,
    options: sorted.map((p) => mapOption(p, need.quantity, recId)),
    related: cas ? relatedFromOthers(related, cas) : [],
    packGroups,
  };
}

async function wrapGroups(groups: CompareGroupResult[], userId?: string) {
  try {
    const { lookupChemHazardBatch } = await import("@/lib/chem-hazard");
    const cases = [...new Set(groups.map((g) => g.cas).filter(Boolean))];
    if (cases.length) {
      const map = await lookupChemHazardBatch(cases);
      for (const g of groups) {
        if (!g.cas) continue;
        const hit = map.get(g.cas);
        if (!hit) continue;
        g.chemTags = hit.tags.filter((t) => t !== "IECSC现有物质");
        g.chemRiskLabel = hit.riskLabel;
        const tags = g.chemTags;
        for (const opt of g.options) {
          opt.product = { ...opt.product, chemTags: tags };
        }
        for (const pg of g.packGroups) {
          pg.option.product = { ...pg.option.product, chemTags: tags };
          pg.options = pg.options.map((o) => ({
            ...o,
            product: { ...o.product, chemTags: tags },
          }));
        }
      }
    }
  } catch {
    /* chem inventory optional */
  }

  const comboSource = groups.filter((g) => !g.ambiguous && g.options.length);
  const bestLines = comboSource
    .map((g) => {
      const opt = g.options.find((o) => o.recommended) ?? g.options[0];
      return opt
        ? {
            kind: "product" as const,
            refId: opt.product.id,
            quantity: g.quantity,
            name: opt.product.name,
            brand: opt.product.brand,
            sku: opt.product.sku,
            amountFen: opt.product.priceFen * g.quantity,
            coldChain: opt.product.coldChain,
            hazardous: opt.product.hazardous,
          }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const priceyLines = comboSource
    .map((g) => {
      const opt = [...g.options].sort((a, b) => b.product.priceFen - a.product.priceFen)[0];
      return opt
        ? {
            kind: "product" as const,
            amountFen: opt.product.priceFen * g.quantity,
            coldChain: opt.product.coldChain,
            hazardous: opt.product.hazardous,
          }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const bestSub = bestLines.reduce((s, i) => s + i.amountFen, 0);
  const bestFreight = freightDetail(bestLines);
  const bestTotals = quoteTotals(bestSub, bestFreight.totalFen);
  const priceySub = priceyLines.reduce((s, i) => s + i.amountFen, 0);
  const priceyFreight = freightFor(priceyLines);
  const priceyTotals = quoteTotals(priceySub, priceyFreight);
  const savingsFen = Math.max(0, priceyTotals.totalFen - bestTotals.totalFen);

  let quote: ReturnType<typeof serializeQuote> | null = null;
  if (userId && bestLines.length) {
    const created = await createOrUpdateQuote(
      userId,
      bestLines.map((l) => ({ kind: "product", refId: l.refId, quantity: l.quantity })),
    );
    quote = serializeQuote(created);
  }

  return {
    scope: "reagents" as const,
    groups,
    combo: {
      quote,
      lines: bestLines.map((l) => {
        const opt = groups.flatMap((g) => g.options).find((o) => o.product.id === l.refId);
        return {
          refId: l.refId,
          name: l.name,
          brand: l.brand,
          sku: l.sku,
          quantity: l.quantity,
          amount: yuanLabel(l.amountFen),
          originalAmount: opt?.originalAmount,
          discountPercent: opt?.discountPercent ?? 0,
        };
      }),
      subtotal: yuanLabel(bestTotals.subtotalFen),
      freight: yuanLabel(bestTotals.freightFen),
      freightNote: bestFreight.note,
      tax: yuanLabel(bestTotals.taxFen),
      total: yuanLabel(bestTotals.totalFen),
      totalFen: bestTotals.totalFen,
      savings: yuanLabel(savingsFen),
      savingsFen,
    },
  };
}

export async function compareByCas(
  cas: string,
  opts?: { quantity?: number; packHint?: string; specHint?: string; query?: string; userId?: string },
) {
  const key = normalizeCas(cas);
  const quantity = Math.max(1, opts?.quantity || 1);
  const need: CompareNeed = { query: opts?.query || key || cas, quantity };
  if (!key) {
    return wrapGroups(
      [
        {
          query: need.query,
          quantity,
          title: need.query,
          groupKey: "",
          cas: "",
          packSize: "",
          ambiguous: false,
          packFocused: false,
          recommendedId: null,
          options: [],
          related: [],
          packGroups: [],
        },
      ],
      opts?.userId,
    );
  }
  const products = await fetchProductsByCas(key);
  const group = assembleOneGroup(need, products, {
    packSize: opts?.packHint,
    spec: opts?.specHint,
    query: need.query,
  });
  return wrapGroups([group], opts?.userId);
}

async function groupFromNameSearch(need: CompareNeed): Promise<CompareGroupResult[]> {
  const casInQuery = extractCas(need.query);
  if (casInQuery) {
    const all = await fetchProductsByCas(casInQuery);
    return [
      assembleOneGroup(need, all, {
        query: need.query,
        packSize: packHintFromQuery(need.query),
      }),
    ];
  }

  const found = await searchCatalog(need.query, { limit: 8 });
  const products = preferNameHits(found.products, need.query);
  if (!products.length) {
    return [assembleOneGroup(need, [])];
  }

  const cases = uniqueNormalizedCas(products);
  if (cases.length === 1) {
    const all = await fetchProductsByCas(cases[0]);
    const seed = products.find((p) => normalizeCas(p.cas) === cases[0]) || products[0];
    return [
      assembleOneGroup(need, all, {
        packSize: seed.packSize,
        spec: seed.spec,
        query: need.query,
      }),
    ];
  }
  if (cases.length === 0) {
    const expanded = await fetchCompareGroup(products[0]);
    return [assembleOneGroup(need, expanded, { query: need.query })];
  }

  const groups: CompareGroupResult[] = [];
  for (const cas of cases.slice(0, 4)) {
    const all = await fetchProductsByCas(cas);
    const seed = products.find((p) => normalizeCas(p.cas) === cas);
    const g = assembleOneGroup(need, all, {
      packSize: seed?.packSize,
      spec: seed?.spec,
      query: need.query,
      ambiguous: true,
    });
    g.title = `${seed?.name || need.query} · CAS ${cas}`;
    groups.push(g);
  }
  return groups;
}

export async function compareReagents(needs: CompareNeed[], userId?: string) {
  const groups: CompareGroupResult[] = [];
  for (const need of needs) {
    groups.push(...(await groupFromNameSearch(need)));
  }
  return wrapGroups(groups, userId);
}

export async function compareAndQuote(query: string, userId?: string) {
  const cas = extractCas(query);
  if (cas && !/[、，]|和|与|以及|还有|\+/.test(query.replace(cas, ""))) {
    return compareByCas(cas, {
      quantity: parseCompareNeeds(query)[0]?.quantity || 1,
      query,
      packHint: packHintFromQuery(query),
      userId,
    });
  }
  return compareReagents(parseCompareNeeds(query), userId);
}

export function wantsReagentCompare(q: string) {
  return /比价|比较|哪个便宜|最便宜|最优|多品牌|品牌/.test(q);
}

export function looksLikeMultiReagent(q: string) {
  if (/订单|开票|售后|地址|发票|检测进度/.test(q)) return false;
  if (/检测|委托/.test(q) && !/乙腈|甲醇|试剂|耗材|枪头|色谱柱/.test(q)) return false;
  return /[、，]|和|与|以及|还有|\+/.test(q);
}
