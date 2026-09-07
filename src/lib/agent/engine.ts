import { searchKnowledge } from "@/lib/knowledge";
import {
  DEMO_USER_ID,
  applyAfterSale,
  applyInvoice,
  confirmQuoteToOrder,
  confirmReceive,
  createOrUpdateQuote,
  getOrder,
  getProduct,
  getTestService,
  handoffToHuman,
  listAddresses,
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

export type ChatCard =
  | { kind: "products"; items: ReturnType<typeof serializeProduct>[] }
  | { kind: "tests"; items: ReturnType<typeof serializeTest>[] }
  | { kind: "quote"; quote: ReturnType<typeof serializeQuote> }
  | { kind: "order"; order: ReturnType<typeof serializeOrder> }
  | { kind: "orders"; orders: ReturnType<typeof serializeOrder>[] }
  | { kind: "doc"; name: string; docKind: string; url: string; note: string }
  | { kind: "handoff"; ticketId: string; message: string }
  | { kind: "pay"; orderId: string; total: string; bank?: string };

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
  lastKind?: "product" | "test";
};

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
  const result = await interpret(q, ctx, userId);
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

async function interpret(q: string, ctx: Ctx, userId: string): Promise<Omit<AgentResult, "conversationId">> {
  const lower = q.toLowerCase();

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
      const inv = await applyInvoice(userId, { orderId, type, email });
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

  if (/下单|确认报价|就这[个份]/.test(q)) {
    let quoteId = ctx.lastQuoteId;
    if (!quoteId) {
      return { reply: "还没有报价单。先告诉我要买的试剂/检测项目和数量，我来出报价。", cards: [], context: {} };
    }
    const order = await confirmQuoteToOrder(userId, quoteId);
    const bank =
      "对公转账：户名 演示科析商贸（上海）有限公司，账号 123456789000，开户行 演示银行张江支行。也可模拟微信支付。";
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

  const cas = q.match(CAS)?.[0];
  const sku = q.match(SKU)?.[0];
  if (cas || sku) {
    const p = await getProduct(cas || sku || "");
    const t = sku ? await getTestService(sku) : null;
    if (p) {
      return {
        reply: productBlurb(p),
        cards: [{ kind: "products", items: [serializeProduct(p)] }],
        context: { lastProductId: p.id, lastKind: "product" as const },
      };
    }
    if (t) {
      return {
        reply: testBlurb(t),
        cards: [{ kind: "tests", items: [serializeTest(t)] }],
        context: { lastTestId: t.id, lastKind: "test" as const },
      };
    }
  }

  const catalog = await searchCatalog(q);
  if (catalog.products.length || catalog.tests.length) {
    const bits: string[] = [];
    if (catalog.products.length) bits.push(`找到 ${catalog.products.length} 个试剂/耗材`);
    if (catalog.tests.length) bits.push(`${catalog.tests.length} 项检测服务`);
    const cards: ChatCard[] = [];
    if (catalog.products.length) {
      cards.push({ kind: "products", items: catalog.products.map(serializeProduct) });
    }
    if (catalog.tests.length) {
      cards.push({ kind: "tests", items: catalog.tests.map(serializeTest) });
    }
    const firstP = catalog.products[0];
    const firstT = catalog.tests[0];
    return {
      reply: `${bits.join("，")}。点卡片加入报价，或直接说「报价」。`,
      cards,
      context: {
        lastProductId: firstP?.id,
        lastTestId: firstT?.id,
        lastKind: (firstT && !firstP ? "test" : "product") as "product" | "test",
      },
    };
  }

  const docs = searchKnowledge(q);
  if (docs.length) {
    return {
      reply: docs.map((d) => d.body.replace(/^#.*\n/, "").trim()).join("\n\n").slice(0, 800),
      cards: [],
      context: {},
    };
  }

  return {
    reply:
      "我是科析智能客服，可以帮你找试剂耗材、检测项目、出报价、下单、查物流/检测进度、开票和售后。试试：「乙腈 HPLC」「CAS 75-05-8」「水质重金属」「查订单」。",
    cards: [],
    context: {},
  };
}

function productBlurb(p: NonNullable<Awaited<ReturnType<typeof getProduct>>>) {
  const flags = [p.coldChain ? "冷链" : null, p.hazardous ? "危化" : null].filter(Boolean).join("，");
  return `${p.brand} ${p.name}（${p.sku}）${p.cas ? ` CAS ${p.cas}` : ""}，${p.spec}，库存 ${p.stock}，货期 ${p.leadDays} 天，${serializeProduct(p).price}${flags ? `，${flags}` : ""}。${p.description} 回复「报价」或指定数量即可出报价单。`;
}

function testBlurb(t: NonNullable<Awaited<ReturnType<typeof getTestService>>>) {
  return `${t.name}（${t.code}），方法 ${t.method}，周期 ${t.turnaroundDays} 个工作日，${serializeTest(t).price}。样品要求：${t.sampleReq}。回复「报价」生成委托报价。`;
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
