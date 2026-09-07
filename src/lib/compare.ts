import { prisma } from "@/lib/db";
import { salePriceFen } from "@/lib/discount";
import { freightDetail, freightFor, quoteTotals } from "@/lib/freight";
import { yuanLabel } from "@/lib/format";
import { createOrUpdateQuote, searchCatalog, serializeProduct, serializeQuote } from "@/lib/tools";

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

function groupKey(p: { compareGroup: string; cas: string; name: string }) {
  return p.compareGroup || p.cas || p.name;
}

async function expandGroup(seedProducts: Awaited<ReturnType<typeof prisma.product.findMany>>) {
  const keys = [...new Set(seedProducts.map(groupKey).filter(Boolean))];
  if (!keys.length) return seedProducts;
  const extra = await prisma.product.findMany({
    where: {
      OR: [
        { compareGroup: { in: keys } },
        { cas: { in: keys.filter((k) => /^\d/.test(k)) } },
      ],
    },
  });
  const map = new Map<string, (typeof extra)[number]>();
  for (const p of [...seedProducts, ...extra]) map.set(p.id, p);
  return [...map.values()];
}

function landedAlone(p: { priceFen: number; quantity: number; coldChain: boolean; hazardous: boolean }) {
  const subtotalFen = p.priceFen * p.quantity;
  const freightFen = freightFor([
    { kind: "product", coldChain: p.coldChain, hazardous: p.hazardous },
  ]);
  return quoteTotals(subtotalFen, freightFen);
}

export async function compareReagents(
  needs: CompareNeed[],
  userId?: string,
) {
  const groups: {
    query: string;
    quantity: number;
    title: string;
    groupKey: string;
    recommendedId: string | null;
    options: {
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
    }[];
  }[] = [];

  for (const need of needs) {
    const found = await searchCatalog(need.query);
    const products = found.products;
    if (!products.length) {
      groups.push({
        query: need.query,
        quantity: need.quantity,
        title: need.query,
        groupKey: "",
        recommendedId: null,
        options: [],
      });
      continue;
    }
    const expanded = await expandGroup(products);
    const primaryKey = groupKey(products[0]);
    const same = expanded.filter((p) => groupKey(p) === primaryKey);
    const pool = same.length > 1 ? same : expanded.filter((p) => groupKey(p) === primaryKey);
    const sorted = [...pool].sort((a, b) => salePriceFen(a.priceFen, a.discountPercent) - salePriceFen(b.priceFen, b.discountPercent));
    const rec = sorted.find((p) => p.stock > 0) ?? sorted[0];
    groups.push({
      query: need.query,
      quantity: need.quantity,
      title: rec?.name || need.query,
      groupKey: primaryKey,
      recommendedId: rec?.id ?? null,
      options: sorted.map((p) => {
        const saleFen = salePriceFen(p.priceFen, p.discountPercent);
        const totals = landedAlone({
          priceFen: saleFen,
          quantity: need.quantity,
          coldChain: p.coldChain,
          hazardous: p.hazardous,
        });
        const product = serializeProduct(p);
        return {
          product,
          quantity: need.quantity,
          unitPrice: yuanLabel(saleFen),
          originalUnitPrice: yuanLabel(p.priceFen),
          amount: yuanLabel(saleFen * need.quantity),
          originalAmount: yuanLabel(p.priceFen * need.quantity),
          discountPercent: product.discountPercent,
          aloneFreight: yuanLabel(totals.freightFen),
          aloneTotal: yuanLabel(totals.totalFen),
          aloneTotalFen: totals.totalFen,
          recommended: rec?.id === p.id,
        };
      }),
    });
  }

  const bestLines = groups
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

  const priceyLines = groups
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

export async function compareAndQuote(query: string, userId?: string) {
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
