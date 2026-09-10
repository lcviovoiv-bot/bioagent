import { extractCas, preferNameHits, uniqueNormalizedCas } from "@/lib/catalog-search";
import { compareByCas, compareReagents, looksLikeMultiReagent, parseCompareNeeds, wantsReagentCompare } from "@/lib/compare";
import { excerptKnowledge, searchKnowledge } from "@/lib/knowledge";
import {
  DEMO_USER_ID,
  addToCart,
  applyAfterSale,
  applyInvoice,
  checkoutCart,
  compareCart,
  confirmQuoteToOrder,
  confirmReceive,
  createOrUpdateQuote,
  getOrder,
  getProduct,
  getTestService,
  handoffToHuman,
  listAddresses,
  listCart,
  listOrders,
  mockPay,
  requestDocument,
  searchCatalog,
  serializeOrder,
  serializeProduct,
  serializeQuote,
  serializeTest,
} from "@/lib/tools";
import { prisma } from "@/lib/db";
import { resolveIntakeByQuery } from "@/lib/intake/schema";
import { startTestIntake } from "@/lib/intake/session";
import type { SerializedIntakeSession } from "@/lib/intake/session";

export type ChatCard =
  | { kind: "products"; items: ReturnType<typeof serializeProduct>[] }
  | { kind: "tests"; items: ReturnType<typeof serializeTest>[] }
  | { kind: "intake"; session: SerializedIntakeSession }
  | { kind: "quote"; quote: ReturnType<typeof serializeQuote> }
  | { kind: "order"; order: ReturnType<typeof serializeOrder> }
  | { kind: "orders"; orders: ReturnType<typeof serializeOrder>[] }
  | { kind: "doc"; name: string; docKind: string; url: string; note: string }
  | { kind: "handoff"; ticketId: string; message: string }
  | { kind: "pay"; orderId: string; total: string; bank?: string }
  | { kind: "compare"; compare: Awaited<ReturnType<typeof compareReagents>> }
  | { kind: "cart"; cart: Awaited<ReturnType<typeof listCart>> };

export type AgentResult = {
  reply: string;
  cards: ChatCard[];
  conversationId: string;
  context: Record<string, unknown>;
};

type Ctx = {
  lastProductId?: string;
  lastTestId?: string;
  lastQuoteId?: string;
  lastOrderId?: string;
  lastIntakeId?: string;
  lastKind?: "product" | "test";
  lastComboSkus?: { sku: string; quantity: number }[];
};

/** True when UI should show multi-pack 规格价格卡 instead of brand table. */
export function shouldShowPackSpecCards(cmp: Awaited<ReturnType<typeof compareReagents>>) {
  const g = cmp.groups[0];
  return Boolean(
    cmp.groups.length === 1 &&
      g &&
      !g.ambiguous &&
      !g.packFocused &&
      (g.packGroups?.length || 0) >= 2,
  );
}

/** Shared compare reply (local agent + DeepSeek post-process). */
export function compareReply(cmp: Awaited<ReturnType<typeof compareReagents>>) {
  const ok = cmp.groups.filter((g) => g.options.length || g.packGroups?.length);
  const miss = cmp.groups.filter((g) => !g.options.length && !g.packGroups?.length).map((g) => g.query);
  const extra = miss.length ? `未纳入比价：${miss.join("、")}（检测服务不参与试剂耗材比价）。` : "";
  if (!ok.length) {
    return {
      reply: `比价只针对试剂耗材。先按名称找到货，再用 CAS 拉齐各品牌比价。${extra || "请发产品名称、CAS 或货号，例如「乙腈 HPLC」。"}`,
      cards: [] as ChatCard[],
      context: {},
    };
  }
  const ambiguous = ok.filter((g) => g.ambiguous);
  if (ambiguous.length > 1) {
    const casList = [...new Set(ambiguous.map((g) => g.cas).filter(Boolean))].join("、");
    return {
      reply: `先按名称找到货，再用 CAS 拉齐各品牌比价。该名称对应多个 CAS（${casList}），请指定 CAS 后再比，或点某一组卡片。耗材无 CAS 时按规格组对照。${extra}`,
      cards: [{ kind: "compare" as const, compare: cmp }],
      context: {
        lastProductId: ok[0]?.recommendedId ?? undefined,
        lastKind: "product" as const,
      },
    };
  }
  const single = ok.length === 1 && !ok[0].ambiguous;
  const packs = ok[0]?.packGroups || [];
  if (single && packs.length >= 2 && !ok[0].packFocused) {
    return {
      // No assistant bubble — pack-spec cards alone are enough.
      reply: "",
      cards: [{ kind: "compare" as const, compare: cmp }],
      context: {
        lastQuoteId: cmp.combo.quote?.id,
        lastProductId: packs[0]?.option.product.id ?? ok[0]?.recommendedId ?? undefined,
        lastKind: "product" as const,
        lastComboSkus: cmp.combo.lines.map((l) => ({ sku: l.sku, quantity: l.quantity })),
      },
    };
  }
  const rec = ok
    .map((g) => {
      const o = g.options.find((x) => x.recommended);
      const cas = g.cas ? ` CAS ${g.cas}` : "";
      return o ? `${g.title}${cas}选 ${o.product.brand}` : "";
    })
    .filter(Boolean)
    .join("，");
  const casNote = ok[0]?.cas
    ? `已用 CAS ${ok[0].cas} 拉齐各品牌`
    : "该品无 CAS，已按规格组对照";
  return {
    reply: `先按名称找到货，再用 CAS 拉齐各品牌比价。${casNote}，按到岸价（货价+运费+13%税）。最优组合：${rec}，合计 ${cmp.combo.total}（${cmp.combo.freightNote}）。相对全选高价品牌约省 ${cmp.combo.savings}。可点卡片下单或加入购物车。${extra}`,
    cards: [{ kind: "compare" as const, compare: cmp }],
    context: {
      lastQuoteId: cmp.combo.quote?.id,
      lastProductId: ok[0]?.recommendedId ?? undefined,
      lastKind: "product" as const,
      lastComboSkus: cmp.combo.lines.map((l) => ({ sku: l.sku, quantity: l.quantity })),
    },
  };
}

const CAS = /\b\d{2,7}-\d{2}-\d\b/;
const SKU = /\b(?:RG|CS|TS)-[A-Z0-9-]+\b/i;
const ORD = /\bORD-\d{8}[A-Z0-9]+\b/i;

async function ensureConversation(conversationId: string | undefined, userId: string) {
  if (conversationId) {
    const existing = await prisma.conversation.findFirst({
      where: { id: conversationId, userId },
    });
    if (existing) return existing;
  }
  return prisma.conversation.create({ data: { userId, context: "{}" } });
}

function parseCtx(raw: string): Ctx {
  try {
    return JSON.parse(raw) as Ctx;
  } catch {
    return {};
  }
}

export async function runLocalAgent(input: {
  query: string;
  conversationId?: string;
  userId?: string;
}): Promise<AgentResult> {
  const userId = input.userId ?? DEMO_USER_ID;
  const conv = await ensureConversation(input.conversationId, userId);
  const ctx = parseCtx(conv.context);
  const q = input.query.trim();
  const result = await interpret(q, ctx, userId, conv.id);
  const nextCtx = { ...ctx, ...result.context };
  await prisma.conversation.update({
    where: { id: conv.id },
    data: { context: JSON.stringify(nextCtx) },
  });
  await prisma.message.create({
    data: { conversationId: conv.id, role: "user", content: q },
  });
  await prisma.message.create({
    data: {
      conversationId: conv.id,
      role: "assistant",
      content: result.reply,
      payload: JSON.stringify(result.cards),
    },
  });
  return { ...result, conversationId: conv.id, context: nextCtx };
}

async function interpret(
  q: string,
  ctx: Ctx,
  userId: string,
  conversationId?: string,
): Promise<Omit<AgentResult, "conversationId">> {
  const lower = q.toLowerCase();

  // 分析测试委托：SEM / ICP-OES/MS 等可配置 intake
  const wantsIntake =
    /填写.*委托|开始.*委托|委托填写|委托要求|start_test_intake/i.test(q) ||
    (!/比价|购物车|订单|开票|coa|sds/i.test(q) && Boolean(resolveIntakeByQuery(q)));
  if (wantsIntake) {
    const schema = resolveIntakeByQuery(q) || (ctx.lastTestId ? resolveIntakeByQuery(ctx.lastTestId) : null);
    if (schema) {
      try {
        const session = await startTestIntake({
          userId,
          conversationId,
          schemaId: schema.id,
          testServiceId: schema.testServiceId,
          query: q,
        });
        const cards: ChatCard[] = [];
        cards.push({ kind: "intake", session });
        return {
          reply: "",
          cards,
          context: {
            lastTestId: session.testServiceId,
            lastIntakeId: session.id,
            lastKind: "test" as const,
          },
        };
      } catch (e) {
        return { reply: e instanceof Error ? e.message : "无法启动委托填写", cards: [], context: {} };
      }
    }
  }


  if (/人工|转人工|投诉经理|合同/.test(q)) {
    const h = await handoffToHuman(userId, q);
    return {
      reply: h.message,
      cards: [{ kind: "handoff", ticketId: h.ticketId, message: h.message }],
      context: {},
    };
  }

  if (/开票|发票|专票|普票/.test(q)) {
    const type = /专票/.test(q) ? "special" : "normal";
    const emailMatch = q.match(/[\w.+-]+@[\w.-]+\.\w+/);
    const email = emailMatch?.[0] ?? "linyan@demo.edu.cn";
    const orderId = q.match(ORD)?.[0] ?? ctx.lastOrderId;
    try {
      const inv = await applyInvoice(userId, { orderId, type, email, status: "issued" });
      return {
        reply: `已申请${type === "special" ? "增值税专用发票" : "电子普通发票"}，抬头为课题组所属单位，发送至 ${email}。发票号 ${inv.id.slice(0, 8)}，演示环境已开具。`,
        cards: [],
        context: {},
      };
    } catch (e) {
      return { reply: e instanceof Error ? e.message : "开票失败", cards: [], context: {} };
    }
  }

  if ((/售后|退货|复测|异议/.test(q) && !/政策|规则|须知|说明/.test(q))) {
    const orderId = q.match(ORD)?.[0] ?? ctx.lastOrderId;
    if (!orderId) {
      const orders = await listOrders(userId);
      return {
        reply: "请告诉我要售后的订单号。下面是你的近期订单。",
        cards: [{ kind: "orders", orders: orders.slice(0, 5).map((o) => serializeOrder(o as never)) }],
        context: {},
      };
    }
    const opened = /已开封|开封/.test(q);
    const as = await applyAfterSale(userId, {
      orderId,
      type: /复测|异议|检测/.test(q) ? "retest" : "return",
      reason: q,
      opened,
      batchNo: q.match(/批次[:：\s]*([A-Za-z0-9-]+)/)?.[1],
    });
    return { reply: as.reply, cards: [], context: { lastOrderId: orderId } };
  }

  if (/确认收货|收到了|报告确认/.test(q)) {
    const orderId = q.match(ORD)?.[0] ?? ctx.lastOrderId;
    if (!orderId) return { reply: "请提供要确认的订单号。", cards: [], context: {} };
    const o = await confirmReceive(userId, orderId);
    return {
      reply: `订单 ${o.id} 已确认完成。如需开票直接说「给这单开票」。`,
      cards: [{ kind: "order", order: serializeOrder((await getOrder(userId, o.id)) as never) }],
      context: { lastOrderId: o.id },
    };
  }

  if (/支付|付款|我已转账|微信支付/.test(q)) {
    const orderId = q.match(ORD)?.[0] ?? ctx.lastOrderId;
    if (!orderId) return { reply: "请提供要支付的订单号。", cards: [], context: {} };
    const method = /转账|对公/.test(q) ? "transfer" : "wechat";
    const o = await mockPay(userId, orderId, method);
    const next =
      o.status === "awaiting_sample"
        ? "已记收款。请按取样须知寄样，外包装注明订单号。"
        : "已记收款，仓库将安排发货。";
    return {
      reply: `${next} 订单 ${o.id} 当前状态：${o.status === "awaiting_sample" ? "待收样" : "待发货"}。`,
      cards: [{ kind: "order", order: serializeOrder((await getOrder(userId, o.id)) as never) }],
      context: { lastOrderId: o.id },
    };
  }

  if (/最优组合加入购物车|把最优组合加入/.test(q)) {
    if (!ctx.lastQuoteId) return { reply: "还没有比价结果。先说「乙腈比价」。", cards: [], context: {} };
    const quote = await prisma.quote.findFirst({
      where: { id: ctx.lastQuoteId, userId },
      include: { items: true },
    });
    if (!quote) return { reply: "找不到刚才的组合报价。", cards: [], context: {} };
    for (const item of quote.items) {
      if (item.kind !== "product") continue;
      await addToCart(userId, item.refId, item.quantity, "product");
    }
    const cart = await listCart(userId);
    return {
      reply: `最优组合已放入购物车，共 ${cart.count} 件，预估 ${cart.total}。`,
      cards: [{ kind: "cart", cart }],
      context: { lastQuoteId: quote.id, lastKind: "product" },
    };
  }

  if (/报价加入购物车|把报价加入购物车/.test(q)) {
    const after = q.replace(/^.*?报价加入购物车\s*/i, "").trim();
    const quoteId = (after && !/\s/.test(after) ? after : null) || ctx.lastQuoteId;
    if (!quoteId) return { reply: "请先生成报价，再加入购物车。", cards: [], context: {} };
    const quote = await prisma.quote.findFirst({
      where: { id: quoteId, userId },
      include: { items: true },
    });
    if (!quote) return { reply: "找不到该报价单。", cards: [], context: {} };
    const seen = new Set<string>();
    for (const item of quote.items) {
      const key = `${item.kind}:${item.refId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await addToCart(userId, item.refId, item.quantity, item.kind === "test" ? "test" : "product");
    }
    const cart = await listCart(userId);
    return {
      reply: `报价行已加入购物车，共 ${cart.count} 件（试剂 ${cart.productCount} · 检测 ${cart.testCount}），预估 ${cart.total}。可继续加购其他检测后一并结算。`,
      cards: [{ kind: "cart", cart }],
      context: { lastQuoteId: quote.id },
    };
  }

  if (/加入购物车|加购/.test(q)) {
    const code = q.match(SKU)?.[0];
    const qty = Number(q.match(/(\d+)\s*(瓶|支|箱|个|份|盒|项|样)/)?.[1] ?? 1);
    try {
      if (code) {
        const test = await getTestService(code);
        const product = test ? null : await getProduct(code);
        if (test) {
          await addToCart(userId, test.id, qty, "test");
          const cart = await listCart(userId);
          return {
            reply: `已将检测「${test.name}」加入购物车。当前 ${cart.count} 件（检测 ${cart.testCount}），预估含税 ${cart.total}。可继续加购其他检测后「结算购物车」。`,
            cards: [{ kind: "cart", cart }],
            context: { lastTestId: test.id, lastKind: "test" },
          };
        }
        if (product) {
          await addToCart(userId, product.id, qty, "product");
          const cart = await listCart(userId);
          return {
            reply: `已加入购物车。当前 ${cart.count} 件，预估含运含税 ${cart.total}。可说「购物车比价」或「结算购物车」。`,
            cards: [{ kind: "cart", cart }],
            context: { lastProductId: product.id, lastKind: "product" },
          };
        }
      }
      if (ctx.lastKind === "test" && ctx.lastTestId) {
        await addToCart(userId, ctx.lastTestId, qty, "test");
        const cart = await listCart(userId);
        return {
          reply: `已将检测服务加入购物车。当前 ${cart.count} 件（检测 ${cart.testCount}），预估含税 ${cart.total}。可继续加购后一并结算。`,
          cards: [{ kind: "cart", cart }],
          context: { lastTestId: ctx.lastTestId, lastKind: "test" },
        };
      }
      if (ctx.lastProductId) {
        await addToCart(userId, ctx.lastProductId, qty, "product");
        const cart = await listCart(userId);
        return {
          reply: `已加入购物车。当前 ${cart.count} 件，预估含运含税 ${cart.total}。可说「购物车比价」或「结算购物车」。`,
          cards: [{ kind: "cart", cart }],
          context: { lastProductId: ctx.lastProductId, lastKind: "product" },
        };
      }
      return { reply: "请先指定试剂货号或检测项目代码，再加入购物车。", cards: [], context: {} };
    } catch (e) {
      return { reply: e instanceof Error ? e.message : "加购失败", cards: [], context: {} };
    }
  }

  if (/购物车/.test(q)) {
    try {
      if (/比价|最优/.test(q)) {
        const cmp = await compareCart(userId);
        return compareReply(cmp);
      }
      if (/结算|下单|报价/.test(q)) {
        const quote = await checkoutCart(userId);
        const sq = serializeQuote(quote);
        const hasTest = quote.items.some((i) => i.kind === "test");
        return {
          reply: hasTest
            ? `已按购物车生成报价（含检测服务），含运含税 ${sq.total}。回复「下单」确认，可一次付多笔检测。`
            : `已按购物车生成报价，含运含税 ${sq.total}。回复「下单」确认。`,
          cards: [{ kind: "quote", quote: sq }],
          context: { lastQuoteId: quote.id, lastKind: hasTest ? "test" : "product" },
        };
      }
      const cart = await listCart(userId);
      if (!cart.items.length) {
        return { reply: "购物车是空的。试剂或检测卡片上可点「加入购物车」。", cards: [], context: {} };
      }
      return {
        reply: `购物车 ${cart.count} 件（试剂 ${cart.productCount} · 检测 ${cart.testCount}），预估 ${cart.total}（含运费 ${cart.freight}）。可「结算购物车」一次付款；试剂可「购物车比价」。`,
        cards: [{ kind: "cart", cart }],
        context: {},
      };
    } catch (e) {
      return { reply: e instanceof Error ? e.message : "购物车失败", cards: [], context: {} };
    }
  }

  if (/选用/.test(q)) {
    const sku = q.match(SKU)?.[0];
    if (!sku) return { reply: "请指定要选用的货号。", cards: [], context: {} };
    const product = await getProduct(sku);
    if (!product) return { reply: `未找到 ${sku}。`, cards: [], context: {} };
    const qty = Number(q.match(/(\d+)\s*(瓶|支|箱|个|份|盒)/)?.[1] ?? 1);
    const quote = await createOrUpdateQuote(userId, [{ kind: "product", refId: product.id, quantity: qty }]);
    return quoteReply(quote, product.hazardous);
  }

  if (wantsReagentCompare(q) || looksLikeMultiReagent(q)) {
    const needs = parseCompareNeeds(q);
    const cmp = await compareReagents(needs, userId);
    return compareReply(cmp);
  }

  if (/下单|确认报价|就这[个份]/.test(q)) {
    const sku = q.match(SKU)?.[0];
    let quoteId = q.match(/报价[:：\s]*([a-z0-9]{20,})/i)?.[1];
    if (!quoteId && sku) {
      const product = await getProduct(sku);
      if (product) {
        const qty = Number(q.match(/(\d+)\s*(瓶|支|箱|个|份|盒)/)?.[1] ?? 1);
        const quote = await createOrUpdateQuote(userId, [{ kind: "product", refId: product.id, quantity: qty }]);
        quoteId = quote.id;
      }
    }
    quoteId = quoteId ?? ctx.lastQuoteId;
    if (!quoteId) {
      return { reply: "还没有报价单。先告诉我要买的试剂/检测项目和数量，我来出报价。", cards: [], context: {} };
    }
    const order = await confirmQuoteToOrder(userId, quoteId);
    const bank =
      "对公转账：户名 演示研域商贸（上海）有限公司，账号 123456789000，开户行 演示银行张江支行。也可模拟微信支付。";
    return {
      reply: `已根据报价生成订单 ${order.id}，应付 ${serializeOrder((await getOrder(userId, order.id)) as never).total}。说「微信支付」或「我已转账」即可完成演示支付。\n${bank}`,
      cards: [
        { kind: "order", order: serializeOrder((await getOrder(userId, order.id)) as never) },
        {
          kind: "pay",
          orderId: order.id,
          total: serializeOrder((await getOrder(userId, order.id)) as never).total,
          bank,
        },
      ],
      context: { lastOrderId: order.id },
    };
  }

  if (/报价|多少钱|询价/.test(q) || (/(\d+)\s*(瓶|支|箱|个|项|份)/.test(q) && (ctx.lastProductId || ctx.lastTestId))) {
    const qty = Number(q.match(/(\d+)\s*(瓶|支|箱|个|项|份)/)?.[1] ?? 1);
    const cas = q.match(CAS)?.[0];
    const sku = q.match(SKU)?.[0];
    let product = cas || sku ? await getProduct(cas || sku || "") : null;
    if (!product && ctx.lastProductId && ctx.lastKind !== "test") product = await getProduct(ctx.lastProductId);
    let test = sku ? await getTestService(sku) : null;
    if (!test && ctx.lastTestId && (ctx.lastKind === "test" || /检测|测试|分析|委托/.test(q) || !product)) {
      test = await getTestService(ctx.lastTestId);
    }
    if (ctx.lastKind === "test" && test) product = null;
    if (!product && !test) {
      const found = await searchCatalog(q.replace(/报价|多少钱|询价/g, "").trim());
      if (found.products[0] && ctx.lastKind !== "test") product = found.products[0];
      else if (found.tests[0]) test = found.tests[0];
    }
    if (product) {
      const quote = await createOrUpdateQuote(userId, [{ kind: "product", refId: product.id, quantity: qty }]);
      return quoteReply(quote, product.hazardous);
    }
    if (test) {
      const schema = resolveIntakeByQuery(test.id) || resolveIntakeByQuery(test.code);
      if (schema) {
        const session = await startTestIntake({
          userId,
          conversationId,
          testServiceId: test.id,
          schemaId: schema.id,
          query: q,
        });
        return {
          reply: "",
          cards: [{ kind: "intake", session }],
          context: { lastTestId: test.id, lastIntakeId: session.id, lastKind: "test" as const },
        };
      }
      const quote = await createOrUpdateQuote(userId, [{ kind: "test", refId: test.id, quantity: qty }]);
      return {
        reply: `已生成检测委托报价，有效期 7 天。确认后生成待付款委托单，付款后按取样须知寄样。回复「下单」确认。`,
        cards: [{ kind: "quote", quote: serializeQuote(quote) }],
        context: { lastQuoteId: quote.id, lastTestId: test.id, lastKind: "test" as const },
      };
    }
  }

  if (/coa|sds|质检|安全说明书/i.test(q)) {
    const id = ctx.lastProductId;
    if (!id) return { reply: "请先指定商品（货号或 CAS），再索取 COA / SDS。", cards: [], context: {} };
    const kind = /sds|安全/.test(lower) ? "sds" : "coa";
    const doc = await requestDocument(id, kind);
    return {
      reply: `这是 ${doc.name} 的${kind.toUpperCase()}（演示文件）。`,
      cards: [{ kind: "doc", name: doc.name, docKind: kind, url: doc.url, note: doc.note }],
      context: {},
    };
  }

  if (/订单|物流|进度|查单/.test(q) || ORD.test(q)) {
    const id = q.match(ORD)?.[0];
    if (id) {
      const o = await getOrder(userId, id);
      if (!o) return { reply: `没有找到订单 ${id}。`, cards: [], context: {} };
      return {
        reply: `订单 ${o.id} 当前「${serializeOrder(o as never).statusLabel}」。`,
        cards: [{ kind: "order", order: serializeOrder(o as never) }],
        context: { lastOrderId: o.id },
      };
    }
    const orders = await listOrders(userId);
    if (!orders.length) return { reply: "你还没有订单。可以说货号或 CAS 让我帮你找货。", cards: [], context: {} };
    return {
      reply: `你名下有 ${orders.length} 笔订单。点卡片查看或告诉我订单号。`,
      cards: [{ kind: "orders", orders: orders.map((o) => serializeOrder(o as never)) }],
      context: {},
    };
  }

  if (/地址/.test(q)) {
    const addrs = await listAddresses(userId);
    const text = addrs
      .map(
        (a) =>
          `${a.isDefault ? "【默认】" : ""} ${a.label} ${a.receiver} ${a.phone} ${a.province}${a.city}${a.district}${a.detail}`,
      )
      .join("\n");
    return { reply: `已登记的收货地址：\n${text}\n如需修改请说明新地址，或到「我的 - 地址管理」。`, cards: [], context: {} };
  }

  const cas = extractCas(q) || q.match(CAS)?.[0] || "";
  const sku = q.match(SKU)?.[0];
  if (cas || sku) {
    const p = cas || sku ? await getProduct(cas || sku || "") : null;
    const t = sku ? await getTestService(sku) : null;
    if (p) {
      if (cas && extractCas(p.cas)) {
        const cmp = await compareByCas(p.cas, {
          quantity: 1,
          packHint: p.packSize,
          specHint: p.spec,
          query: q,
          userId,
        });
        if (cmp.groups.some((g) => g.options.length)) return compareReply(cmp);
      }
      const cmp = await compareReagents([{ query: p.sku, quantity: 1 }], userId);
      if (cmp.groups.some((g) => g.options.length > 1)) return compareReply(cmp);
      return {
        reply: productBlurb(p),
        cards: [{ kind: "products", items: [serializeProduct(p)] }],
        context: { lastProductId: p.id, lastKind: "product" as const },
      };
    }
    if (t) {
      const schema = resolveIntakeByQuery(t.id) || resolveIntakeByQuery(t.code);
      if (schema) {
        try {
          const session = await startTestIntake({
          userId,
          conversationId,
          testServiceId: t.id,
          schemaId: schema.id,
          query: q,
        });
          return {
            reply: "",
            cards: [{ kind: "intake", session }],
            context: { lastTestId: t.id, lastIntakeId: session.id, lastKind: "test" as const },
          };
        } catch {
          /* fall through */
        }
      }
      return {
        reply: testBlurb(t),
        cards: [{ kind: "tests", items: [serializeTest(t)] }],
        context: { lastTestId: t.id, lastKind: "test" as const },
      };
    }
  }

  const catalog = await searchCatalog(q);
  if (catalog.products.length) {
    const casList = uniqueNormalizedCas(preferNameHits(catalog.products, q));
    if (casList.length > 1 && !wantsReagentCompare(q)) {
      const cards: ChatCard[] = [{ kind: "products", items: catalog.products.map(serializeProduct) }];
      return {
        reply: `先按名称找到货，再用 CAS 拉齐各品牌比价。当前命中多个 CAS（${casList.slice(0, 6).join("、")}），请点某一条「比价」或回复具体 CAS。无 CAS 的耗材仍按规格组对照。`,
        cards,
        context: {
          lastProductId: catalog.products[0]?.id,
          lastKind: "product" as const,
        },
      };
    }
    const cmp = await compareReagents(parseCompareNeeds(q), userId);
    const uniqueCas = casList.length === 1;
    const multiBrand = cmp.groups.some((g) => g.options.length > 1);
    const hasOptions = cmp.groups.some(
      (g) => g.options.length >= 1 || (g.packGroups?.length || 0) >= 1,
    );
    if (hasOptions && (uniqueCas || multiBrand || wantsReagentCompare(q))) {
      const cards: ChatCard[] = [{ kind: "compare", compare: cmp }];
      const r = compareReply(cmp);
      return {
        ...r,
        cards,
        reply: r.reply,
      };
    }
  }
  if (catalog.products.length || catalog.tests.length) {
    // Intake-backed tests: open the form directly — no redundant service summary card.
    if (!catalog.products.length && catalog.tests.length) {
      const t = catalog.tests[0];
      const schema = resolveIntakeByQuery(t.id) || resolveIntakeByQuery(t.code);
      if (schema) {
        try {
          const session = await startTestIntake({
            userId,
            conversationId,
            testServiceId: t.id,
            schemaId: schema.id,
            query: q,
          });
          return {
            reply: "",
            cards: [{ kind: "intake", session }],
            context: { lastTestId: t.id, lastIntakeId: session.id, lastKind: "test" as const },
          };
        } catch {
          /* fall through */
        }
      }
    }
    const bits: string[] = [];
    if (catalog.products.length) bits.push(`找到 ${catalog.products.length} 个试剂/耗材`);
    const plainTests = catalog.tests.filter(
      (t) => !resolveIntakeByQuery(t.id) && !resolveIntakeByQuery(t.code),
    );
    if (plainTests.length) bits.push(`${plainTests.length} 项检测服务`);
    else if (catalog.tests.length && catalog.products.length) {
      bits.push(`${catalog.tests.length} 项检测（请直接发送项目名填写委托）`);
    }
    const cards: ChatCard[] = [];
    if (catalog.products.length) {
      cards.push({ kind: "products", items: catalog.products.map(serializeProduct) });
    }
    if (plainTests.length) {
      cards.push({ kind: "tests", items: plainTests.map(serializeTest) });
    }
    if (!cards.length && !bits.length) {
      /* keep falling through */
    } else if (cards.length || bits.length) {
      const firstP = catalog.products[0];
      const firstT = catalog.tests[0];
      return {
        reply: `${bits.join("，")}。先按名称找到货，再用 CAS 拉齐各品牌比价。点卡片「比价」或直接说「报价」。`,
        cards,
        context: {
          lastProductId: firstP?.id,
          lastTestId: firstT?.id,
          lastKind: (firstT && !firstP ? "test" : "product") as "product" | "test",
        },
      };
    }
  }

  const docs = searchKnowledge(q, /预约须知|仪器详情/.test(q) ? 1 : 4);
  if (docs.length) {
    return {
      reply: docs
        .map((d) => excerptKnowledge(d.body.replace(/^#.*\n/, "").trim(), q, 1600))
        .join("\n\n")
        .slice(0, 2000),
      cards: [],
      context: {},
    };
  }

  return {
    reply:
      "我是研域智能客服。先按名称找到货，再用 CAS 拉齐各品牌比价。发送试剂名称、CAS、货号即可出现产品信息；发送测试项目即可出现委托要求。",
    cards: [],
    context: {},
  };
}

function productBlurb(p: NonNullable<Awaited<ReturnType<typeof getProduct>>>) {
  const flags = [p.coldChain ? "冷链" : null, p.hazardous ? "危化" : null].filter(Boolean).join("，");
  const s = serializeProduct(p);
  const price =
    s.discountPercent > 0
      ? `原价 ${s.originalPrice}，折扣 ${s.discountPercent}%，优惠价 ${s.salePrice}`
      : s.price;
  return `${p.brand} ${p.name}（${p.sku}）${p.cas ? ` CAS ${p.cas}` : ""}，${p.spec}，库存 ${p.stock}，货期 ${p.leadDays} 天，${price}${flags ? `，${flags}` : ""}。${p.description} 回复「报价」或指定数量即可出报价单。`;
}

function testBlurb(t: NonNullable<Awaited<ReturnType<typeof getTestService>>>) {
  return `${t.name}（${t.code}），方法 ${t.method}，周期 ${t.turnaroundDays} 个工作日，${serializeTest(t).price}。样品要求：${t.sampleReq}。` + (serializeTest(t).intakeSchemaId ? "请填写委托卡片后提交报价。" : "回复「报价」生成委托报价。");
}

function quoteReply(quote: Awaited<ReturnType<typeof createOrUpdateQuote>>, hazardous?: boolean) {
  const extra = hazardous ? " 该品为危化品，请确认地址中已填写危化收货备注。" : "";
  return {
    reply: `报价已生成，含税含运，有效期至 ${quote.validUntil.toISOString().slice(0, 10)}。回复「下单」生成待付款订单。${extra}`,
    cards: [{ kind: "quote" as const, quote: serializeQuote(quote) }],
    context: { lastQuoteId: quote.id, lastKind: "product" as const },
  };
}

export async function loadHistory(conversationId: string) {
  return prisma.message.findMany({
    where: { conversationId },
    orderBy: { createdAt: "asc" },
  });
}
