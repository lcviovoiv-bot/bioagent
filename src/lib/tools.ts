import { prisma } from "@/lib/db";
import { clampDiscountPercent, salePriceFen } from "@/lib/discount";
import { AFTER_SALE_POLICY, DEMO_USER_ID, displayStatus, yuanLabel } from "@/lib/format";
import { freightDetail, freightFor, freightNoteFromFen, quoteTotals } from "@/lib/freight";
import { listKnowledge, searchKnowledge } from "@/lib/knowledge";
import { getIntakeSchema, resolveIntakeByQuery } from "@/lib/intake/schema";
import { nanoid } from "nanoid";

export type CatalogHit =
  | { type: "product"; item: Awaited<ReturnType<typeof prisma.product.findMany>>[number] }
  | { type: "test"; item: Awaited<ReturnType<typeof prisma.testService.findMany>>[number] };

export async function searchCatalog(q: string, opts?: { brand?: string; limit?: number }) {
  const { searchProductsIndexed } = await import("@/lib/catalog-search");
  const query = q.trim();
  const take = opts?.limit;
  if (!query) {
    const [products, tests] = await Promise.all([
      searchProductsIndexed("", { brand: opts?.brand, limit: take ?? 8 }),
      prisma.testService.findMany({ take: 6 }),
    ]);
    return { products, tests };
  }

  const intake = resolveIntakeByQuery(query);
  if (intake) {
    const test = await getTestService(intake.testServiceId);
    const exactAlias = intake.aliases.some((a) => a.toLowerCase() === query.toLowerCase());
    const shortOrAlias =
      exactAlias ||
      /^(SEM|扫描电镜|扫描电子显微镜|材料\s*SEM|TS-SEM|ICP|ICP-OES|ICP-MS|ICP-OES\/MS|TS-ICP-OES-MS)$/i.test(
        query,
      ) ||
      query.length <= 12;
    if (test && shortOrAlias) {
      return { products: [], tests: [test] };
    }
    const products = await searchProductsIndexed(query, { brand: opts?.brand, limit: take });
    const tests = await prisma.testService.findMany({
      where: {
        OR: [
          { id: intake.testServiceId },
          { name: { contains: query } },
          { code: { contains: query } },
          { method: { contains: query } },
          { description: { contains: query } },
        ],
      },
      take: 8,
    });
    const ordered = test ? [test, ...tests.filter((t) => t.id !== test.id)] : tests;
    return { products, tests: ordered };
  }

  const products = await searchProductsIndexed(query, { brand: opts?.brand, limit: take });
  const tests = await prisma.testService.findMany({
    where: {
      OR: [
        { name: { contains: query } },
        { code: { contains: query } },
        { method: { contains: query } },
        { description: { contains: query } },
      ],
    },
    take: 8,
  });
  const bySchema = getIntakeSchema(query);
  if (bySchema) {
    const t = await getTestService(bySchema.testServiceId);
    if (t && !tests.some((x) => x.id === t.id)) tests.unshift(t);
  }
  return { products, tests };
}

export async function getProduct(id: string) {
  const raw = id.trim();
  const hit = await prisma.product.findFirst({
    where: { OR: [{ id: raw }, { sku: raw }, { cas: raw }] },
  });
  if (hit) return hit;
  const { fetchProductsByCas, normalizeCas } = await import("@/lib/catalog-search");
  const cas = normalizeCas(raw);
  if (!cas) return null;
  const byCas = await fetchProductsByCas(cas, 1);
  return byCas[0] || null;
}

export async function getTestService(id: string) {
  return prisma.testService.findFirst({
    where: { OR: [{ id }, { code: id }] },
  });
}

type QuoteLine = { kind: "product" | "test"; refId: string; quantity: number };

type QuoteItemInput = {
  kind: string;
  refId: string;
  name: string;
  spec: string;
  quantity: number;
  unitPriceFen: number;
  amountFen: number;
  originalUnitPriceFen: number;
  discountPercent: number;
  coldChain?: boolean;
  hazardous?: boolean;
};

async function persistQuote(
  userId: string,
  items: QuoteItemInput[],
  quoteId?: string,
  remark?: string,
  totalsOverride?: { subtotalFen: number; freightFen: number; taxFen: number; totalFen: number },
) {
  const subtotalFen = totalsOverride?.subtotalFen ?? items.reduce((s, i) => s + i.amountFen, 0);
  const freightFen = totalsOverride?.freightFen ?? freightFor(items);
  const computed = quoteTotals(subtotalFen, freightFen);
  const taxFen = totalsOverride?.taxFen ?? computed.taxFen;
  const totalFen = totalsOverride?.totalFen ?? computed.totalFen;
  const validUntil = new Date(Date.now() + 7 * 86400000);

  const data = {
    userId,
    status: "sent",
    subtotalFen,
    freightFen,
    taxFen,
    totalFen,
    validUntil,
    remark: remark || "",
    items: {
      create: items.map(({ coldChain, hazardous, ...rest }) => rest),
    },
  };

  if (quoteId) {
    await prisma.quoteItem.deleteMany({ where: { quoteId } });
    return prisma.quote.update({
      where: { id: quoteId },
      data: {
        ...data,
        items: data.items,
      },
      include: { items: true },
    });
  }

  return prisma.quote.create({ data, include: { items: true } });
}

export async function createOrUpdateQuote(
  userId: string,
  lines: QuoteLine[],
  quoteId?: string,
  remark?: string,
) {
  const items: QuoteItemInput[] = [];

  for (const line of lines) {
    if (line.kind === "product") {
      const p = await getProduct(line.refId);
      if (!p) throw new Error(`未找到商品 ${line.refId}`);
      const qty = Math.max(1, line.quantity);
      const discountPercent = clampDiscountPercent(p.discountPercent);
      const unit = salePriceFen(p.priceFen, discountPercent);
      items.push({
        kind: "product",
        refId: p.id,
        name: p.name,
        spec: p.spec,
        quantity: qty,
        unitPriceFen: unit,
        amountFen: unit * qty,
        originalUnitPriceFen: p.priceFen,
        discountPercent,
        coldChain: p.coldChain,
        hazardous: p.hazardous,
      });
    } else {
      const t = await getTestService(line.refId);
      if (!t) throw new Error(`未找到检测项目 ${line.refId}`);
      const qty = Math.max(1, line.quantity);
      items.push({
        kind: "test",
        refId: t.id,
        name: t.name,
        spec: remark ? `${t.method}｜见委托备注` : t.method,
        quantity: qty,
        unitPriceFen: t.priceFen,
        amountFen: t.priceFen * qty,
        originalUnitPriceFen: t.priceFen,
        discountPercent: 0,
      });
    }
  }

  return persistQuote(userId, items, quoteId, remark);
}

/** 检测委托：按选项计价生成报价行（报价单即测试清单）。 */
export async function createOrUpdateIntakeQuote(opts: {
  userId: string;
  testServiceId: string;
  lines: Array<{
    name: string;
    spec: string;
    quantity: number;
    unitPriceFen: number;
    amountFen: number;
    key?: string;
  }>;
  subtotalFen: number;
  freightFen: number;
  taxFen: number;
  totalFen: number;
  quoteId?: string;
  remark?: string;
}) {
  const items: QuoteItemInput[] = opts.lines.map((l, idx) => ({
    kind: "test",
    refId: opts.testServiceId,
    name: l.name,
    spec: l.spec || (l.key ? `清单项 ${l.key}` : "检测选项"),
    quantity: Math.max(1, l.quantity),
    unitPriceFen: l.unitPriceFen,
    amountFen: l.amountFen,
    originalUnitPriceFen: l.unitPriceFen,
    discountPercent: 0,
  }));
  if (!items.length) {
    const t = await getTestService(opts.testServiceId);
    if (!t) throw new Error(`未找到检测项目 ${opts.testServiceId}`);
    items.push({
      kind: "test",
      refId: t.id,
      name: t.name,
      spec: t.method,
      quantity: 1,
      unitPriceFen: t.priceFen,
      amountFen: t.priceFen,
      originalUnitPriceFen: t.priceFen,
      discountPercent: 0,
    });
  }
  return persistQuote(opts.userId, items, opts.quoteId, opts.remark, {
    subtotalFen: opts.subtotalFen,
    freightFen: opts.freightFen,
    taxFen: opts.taxFen,
    totalFen: opts.totalFen,
  });
}

export async function confirmQuoteToOrder(userId: string, quoteId: string, addressId?: string) {
  const quote = await prisma.quote.findFirst({
    where: { id: quoteId, userId },
    include: { items: true },
  });
  if (!quote) throw new Error("报价单不存在");
  let address = addressId
    ? await prisma.address.findFirst({ where: { id: addressId, userId } })
    : await prisma.address.findFirst({ where: { userId, isDefault: true } });
  if (!address) {
    address = await prisma.address.findFirst({ where: { userId } });
  }
  const kind = quote.items.every((i) => i.kind === "test")
    ? "test"
    : quote.items.some((i) => i.kind === "test")
      ? "mixed"
      : "product";
  const order = await prisma.order.create({
    data: {
      id: `ORD-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}${nanoid(4).toUpperCase()}`,
      userId,
      addressId: address?.id,
      quoteId: quote.id,
      kind,
      status: "pending_pay",
      subtotalFen: quote.subtotalFen,
      freightFen: quote.freightFen,
      taxFen: quote.taxFen,
      totalFen: quote.totalFen,
      remark: quote.remark || "",
      items: {
        create: quote.items.map((i) => ({
          kind: i.kind,
          refId: i.refId,
          name: i.name,
          spec: i.spec,
          quantity: i.quantity,
          unitPriceFen: i.unitPriceFen,
          amountFen: i.amountFen,
        })),
      },
    },
    include: { items: true, address: true },
  });
  await prisma.quote.update({ where: { id: quote.id }, data: { status: "confirmed" } });
  // Keep IntakeSession / 测试清单 in sync so ops can filter「已下单」
  await prisma.intakeSession.updateMany({
    where: { quoteId: quote.id },
    data: { status: "ordered" },
  });
  return order;
}

export async function listOrders(userId: string, status?: string) {
  const where: { userId: string; status?: string } = { userId };
  if (status && status !== "all") {
    if (status === "pending_ship") {
      return prisma.order.findMany({
        where: { userId, status: { in: ["pending_ship", "awaiting_sample", "in_testing"] } },
        include: { items: true, shipments: true, payments: true, address: true },
        orderBy: { createdAt: "desc" },
      });
    }
    if (status === "pending_receive") {
      return prisma.order.findMany({
        where: { userId, status: { in: ["pending_receive", "report_ready"] } },
        include: { items: true, shipments: true, payments: true, address: true },
        orderBy: { createdAt: "desc" },
      });
    }
    where.status = status;
  }
  return prisma.order.findMany({
    where,
    include: { items: true, shipments: true, payments: true, address: true },
    orderBy: { createdAt: "desc" },
  });
}

export async function getOrder(userId: string, id: string) {
  return prisma.order.findFirst({
    where: { userId, id },
    include: { items: true, shipments: true, payments: true, address: true, invoices: true, afterSales: true },
  });
}

export async function mockPay(userId: string, orderId: string, method: "wechat" | "transfer") {
  const order = await prisma.order.findFirst({ where: { id: orderId, userId } });
  if (!order) throw new Error("订单不存在");
  if (order.status !== "pending_pay") throw new Error("当前状态不可支付");
  await prisma.payment.create({
    data: { orderId, method, amountFen: order.totalFen, status: "paid" },
  });
  const next = order.kind === "test" ? "awaiting_sample" : "pending_ship";
  return prisma.order.update({
    where: { id: orderId },
    data: { status: next, payMethod: method },
    include: { items: true, payments: true },
  });
}

export async function confirmReceive(userId: string, orderId: string) {
  const order = await prisma.order.findFirst({ where: { id: orderId, userId } });
  if (!order) throw new Error("订单不存在");
  if (!["pending_receive", "report_ready"].includes(order.status)) {
    throw new Error("当前状态不可确认");
  }
  return prisma.order.update({
    where: { id: orderId },
    data: { status: "completed" },
    include: { items: true },
  });
}

export async function listAddresses(userId: string) {
  return prisma.address.findMany({ where: { userId }, orderBy: { isDefault: "desc" } });
}

export async function upsertAddress(
  userId: string,
  input: {
    id?: string;
    label: string;
    receiver: string;
    phone: string;
    province: string;
    city: string;
    district: string;
    detail: string;
    isDefault?: boolean;
    coldChain?: boolean;
    hazardNote?: string;
  },
) {
  if (input.isDefault) {
    await prisma.address.updateMany({ where: { userId }, data: { isDefault: false } });
  }
  if (input.id) {
    return prisma.address.update({
      where: { id: input.id },
      data: { ...input, userId },
    });
  }
  return prisma.address.create({ data: { ...input, userId, isDefault: input.isDefault ?? false } });
}

export async function deleteAddress(userId: string, id: string) {
  const existing = await prisma.address.findFirst({ where: { id, userId } });
  if (!existing) throw new Error("地址不存在");
  // Keep historical orders; addressId is optional on Order.
  await prisma.order.updateMany({ where: { addressId: id }, data: { addressId: null } });
  await prisma.address.delete({ where: { id } });
  return { ok: true };
}

export type InvoiceHeaderInput = {
  id?: string;
  title: string;
  taxNo: string;
  bankName?: string;
  bankAccount?: string;
  regAddress?: string;
  regPhone?: string;
  recipientName?: string;
  recipientAddress?: string;
  email?: string;
  isDefault?: boolean;
};

export async function listInvoiceHeaders(userId: string) {
  return prisma.invoiceHeader.findMany({
    where: { userId },
    orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
  });
}

export async function upsertInvoiceHeader(userId: string, input: InvoiceHeaderInput) {
  const title = input.title.trim();
  const taxNo = input.taxNo.trim();
  if (!title) throw new Error("请填写发票抬头");
  if (!taxNo) throw new Error("请填写企业税号");
  const data = {
    title,
    taxNo,
    bankName: (input.bankName || "").trim(),
    bankAccount: (input.bankAccount || "").trim(),
    regAddress: (input.regAddress || "").trim(),
    regPhone: (input.regPhone || "").trim(),
    recipientName: (input.recipientName || "").trim(),
    recipientAddress: (input.recipientAddress || "").trim(),
    email: (input.email || "").trim(),
    isDefault: Boolean(input.isDefault),
  };
  if (data.isDefault) {
    await prisma.invoiceHeader.updateMany({ where: { userId }, data: { isDefault: false } });
  }
  if (input.id) {
    const existing = await prisma.invoiceHeader.findFirst({ where: { id: input.id, userId } });
    if (!existing) throw new Error("抬头不存在");
    return prisma.invoiceHeader.update({ where: { id: input.id }, data });
  }
  return prisma.invoiceHeader.create({ data: { ...data, userId } });
}

export async function deleteInvoiceHeader(userId: string, id: string) {
  const existing = await prisma.invoiceHeader.findFirst({ where: { id, userId } });
  if (!existing) throw new Error("抬头不存在");
  await prisma.invoiceHeader.delete({ where: { id } });
  return { ok: true };
}

export async function setDefaultInvoiceHeader(userId: string, id: string) {
  const existing = await prisma.invoiceHeader.findFirst({ where: { id, userId } });
  if (!existing) throw new Error("抬头不存在");
  await prisma.invoiceHeader.updateMany({ where: { userId }, data: { isDefault: false } });
  return prisma.invoiceHeader.update({ where: { id }, data: { isDefault: true } });
}

export function isInvoiceEligibleStatus(status: string) {
  // 已付款后的各履约态均可开票（排除待付款）
  return Boolean(status) && status !== "pending_pay";
}

export type ApplyInvoiceInput = {
  orderId?: string;
  orderIds?: string[];
  type: "normal" | "special";
  email?: string;
  title?: string;
  taxNo?: string;
  bankName?: string;
  bankAccount?: string;
  regAddress?: string;
  regPhone?: string;
  recipientName?: string;
  recipientAddress?: string;
  headerId?: string;
  /** 对话工具等演示路径可立即开具；H5 表单默认 pending */
  status?: "pending" | "issued";
  saveHeader?: boolean;
  setDefaultHeader?: boolean;
};

export async function applyInvoice(userId: string, input: ApplyInvoiceInput) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });

  const orderIds = Array.from(
    new Set(
      [...(input.orderIds || []), ...(input.orderId ? [input.orderId] : [])]
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  );

  let amountFen = 0;
  for (const oid of orderIds) {
    const order = await getOrder(userId, oid);
    if (!order) throw new Error(`订单不存在：${oid}`);
    if (order.status === "pending_pay") throw new Error("请先完成付款再开票");
    if (!isInvoiceEligibleStatus(order.status)) throw new Error(`订单 ${oid} 当前状态不可开票`);
    amountFen += order.totalFen;
  }

  let headerSnapshot = {
    title: (input.title || "").trim() || user.orgName,
    taxNo: (input.taxNo || "").trim() || user.taxNo,
    bankName: (input.bankName || "").trim(),
    bankAccount: (input.bankAccount || "").trim(),
    regAddress: (input.regAddress || "").trim(),
    regPhone: (input.regPhone || "").trim(),
    recipientName: (input.recipientName || "").trim(),
    recipientAddress: (input.recipientAddress || "").trim(),
    email: (input.email || "").trim() || "linyan@demo.edu.cn",
  };

  if (input.headerId) {
    const header = await prisma.invoiceHeader.findFirst({
      where: { id: input.headerId, userId },
    });
    if (!header) throw new Error("所选抬头不存在");
    headerSnapshot = {
      title: header.title,
      taxNo: header.taxNo,
      bankName: header.bankName,
      bankAccount: header.bankAccount,
      regAddress: header.regAddress,
      regPhone: header.regPhone,
      recipientName: header.recipientName,
      recipientAddress: header.recipientAddress,
      email: (input.email || header.email || headerSnapshot.email).trim(),
    };
  }

  if (!headerSnapshot.title) throw new Error("请填写发票抬头");
  if (!headerSnapshot.taxNo) throw new Error("请填写企业税号");
  if (input.type === "special" && !headerSnapshot.taxNo) {
    throw new Error("专票需要纳税人识别号");
  }

  let headerId = input.headerId || null;
  if (input.saveHeader) {
    const saved = await upsertInvoiceHeader(userId, {
      id: input.headerId,
      ...headerSnapshot,
      isDefault: Boolean(input.setDefaultHeader),
    });
    headerId = saved.id;
  } else if (input.setDefaultHeader && headerId) {
    await setDefaultInvoiceHeader(userId, headerId);
  }

  const status = input.status || (orderIds.length ? "pending" : "issued");

  return prisma.invoice.create({
    data: {
      userId,
      orderId: orderIds[0] || null,
      orderIdsJson: JSON.stringify(orderIds),
      type: input.type,
      title: headerSnapshot.title,
      taxNo: headerSnapshot.taxNo,
      bankName: headerSnapshot.bankName,
      bankAccount: headerSnapshot.bankAccount,
      regAddress: headerSnapshot.regAddress,
      regPhone: headerSnapshot.regPhone,
      recipientName: headerSnapshot.recipientName,
      recipientAddress: headerSnapshot.recipientAddress,
      email: headerSnapshot.email,
      amountFen,
      status,
      headerId,
    },
  });
}

export function serializeInvoice(inv: Awaited<ReturnType<typeof applyInvoice>>) {
  let orderIds: string[] = [];
  try {
    orderIds = JSON.parse(inv.orderIdsJson || "[]") as string[];
  } catch {
    orderIds = inv.orderId ? [inv.orderId] : [];
  }
  if (!orderIds.length && inv.orderId) orderIds = [inv.orderId];
  return {
    ...inv,
    orderIds,
    statusLabel:
      inv.status === "issued" ? "已开具" : inv.status === "rejected" ? "已驳回" : "处理中",
    typeLabel: inv.type === "special" ? "增值税专用发票" : "电子普通发票",
  };
}

export async function applyAfterSale(
  userId: string,
  input: { orderId: string; type: string; reason: string; opened?: boolean; batchNo?: string },
) {
  const order = await getOrder(userId, input.orderId);
  if (!order) throw new Error("订单不存在");
  if (order.kind === "test") {
    return prisma.afterSale.create({
      data: {
        userId,
        orderId: order.id,
        type: input.type || "retest",
        reason: input.reason,
        opened: false,
        status: "reviewing",
        reply: AFTER_SALE_POLICY.test + " 已登记异议/复测申请，实验室将在 1 个工作日内回复。",
      },
    });
  }
  if (input.opened) {
    if (!input.batchNo) {
      return prisma.afterSale.create({
        data: {
          userId,
          orderId: order.id,
          type: "quality",
          reason: input.reason,
          opened: true,
          status: "rejected",
          reply: AFTER_SALE_POLICY.opened + " 请补充批次号后重新提交质量投诉。",
        },
      });
    }
    return prisma.afterSale.create({
      data: {
        userId,
        orderId: order.id,
        type: "quality",
        reason: input.reason,
        opened: true,
        batchNo: input.batchNo,
        status: "reviewing",
        reply: "已收到质量投诉（含批次号），质检将复核。",
      },
    });
  }
  return prisma.afterSale.create({
    data: {
      userId,
      orderId: order.id,
      type: input.type || "return",
      reason: input.reason,
      opened: false,
      status: "approved",
      reply: AFTER_SALE_POLICY.unopened + " 演示环境已预审通过，请按原包装寄回。",
    },
  });
}

export async function requestDocument(refId: string, kind: "coa" | "sds") {
  const p = await getProduct(refId);
  if (!p) throw new Error("未找到商品");
  return {
    name: p.name,
    kind,
    url: kind === "coa" ? p.coaUrl : p.sdsUrl,
    note: "演示文件，正式环境将发送对应批次证书。",
  };
}

export async function handoffToHuman(userId: string, reason: string) {
  return {
    ticketId: `HUM-${nanoid(6).toUpperCase()}`,
    status: "queued",
    reason,
    message: "已记录并转交人工客服，工作日 2 小时内电话/微信回访（演示）。",
  };
}

export async function opsAdvance(orderId: string, action: "ship" | "receive_sample" | "finish_test") {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new Error("订单不存在");
  if (action === "ship") {
    if (order.status !== "pending_ship") throw new Error("非待发货订单");
    await prisma.shipment.create({
      data: {
        orderId,
        carrier: "顺丰",
        trackingNo: `SF${Date.now().toString().slice(-10)}`,
        status: "in_transit",
        coldChain: false,
        shippedAt: new Date(),
      },
    });
    return prisma.order.update({
      where: { id: orderId },
      data: { status: "pending_receive" },
      include: { items: true, shipments: true },
    });
  }
  if (action === "receive_sample") {
    if (order.status !== "awaiting_sample") throw new Error("非待收样");
    return prisma.order.update({
      where: { id: orderId },
      data: { status: "in_testing" },
      include: { items: true },
    });
  }
  if (action === "finish_test") {
    if (order.status !== "in_testing") throw new Error("非检测中");
    return prisma.order.update({
      where: { id: orderId },
      data: { status: "report_ready" },
      include: { items: true },
    });
  }
  throw new Error("未知动作");
}

export async function listInvoices(userId: string) {
  const rows = await prisma.invoice.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
  return rows.map(serializeInvoice);
}

export async function listAfterSales(userId: string) {
  return prisma.afterSale.findMany({
    where: { userId },
    include: { order: true },
    orderBy: { createdAt: "desc" },
  });
}

export async function getUser(userId = DEMO_USER_ID) {
  return prisma.user.findUniqueOrThrow({ where: { id: userId } });
}

export function serializeQuote(q: Awaited<ReturnType<typeof createOrUpdateQuote>>) {
  const originalSubtotalFen = q.items.reduce((s, i) => {
    const originalUnit = i.originalUnitPriceFen || i.unitPriceFen;
    return s + originalUnit * i.quantity;
  }, 0);
  const hasDiscount = q.items.some((i) => (i.discountPercent ?? 0) > 0);
  return {
    id: q.id,
    status: q.status,
    validUntil: q.validUntil,
    remark: "remark" in q ? String((q as { remark?: string }).remark || "") : "",
    originalSubtotal: yuanLabel(originalSubtotalFen),
    originalSubtotalFen,
    subtotal: yuanLabel(q.subtotalFen),
    freight: yuanLabel(q.freightFen),
    tax: yuanLabel(q.taxFen),
    total: yuanLabel(q.totalFen),
    totalFen: q.totalFen,
    hasDiscount,
    freightNote: freightNoteFromFen(q.freightFen),
    items: q.items.map((i) => {
      const discountPercent = i.discountPercent ?? 0;
      const originalUnit = i.originalUnitPriceFen || i.unitPriceFen;
      return {
        kind: i.kind,
        refId: i.refId,
        name: i.name,
        spec: i.spec,
        quantity: i.quantity,
        discountPercent,
        originalUnitPrice: yuanLabel(originalUnit),
        originalAmount: yuanLabel(originalUnit * i.quantity),
        unitPrice: yuanLabel(i.unitPriceFen),
        amount: yuanLabel(i.amountFen),
      };
    }),
  };
}

export function serializeOrder(o: NonNullable<Awaited<ReturnType<typeof getOrder>>>) {
  return {
    id: o.id,
    kind: o.kind,
    status: o.status,
    statusLabel: displayStatus(o),
    total: yuanLabel(o.totalFen),
    totalFen: o.totalFen,
    freight: yuanLabel(o.freightFen),
    tax: yuanLabel(o.taxFen),
    subtotal: yuanLabel(o.subtotalFen),
    payMethod: o.payMethod,
    remark: o.remark,
    createdAt: o.createdAt,
    address: o.address,
    items: o.items,
    shipments: o.shipments,
    payments: o.payments,
    invoices: "invoices" in o ? o.invoices : [],
    afterSales: "afterSales" in o ? o.afterSales : [],
  };
}

export function serializeProduct(p: NonNullable<Awaited<ReturnType<typeof getProduct>>> & { chemTags?: string[] }) {
  const discountPercent = clampDiscountPercent(p.discountPercent);
  const saleFen = salePriceFen(p.priceFen, discountPercent);
  return {
    id: p.id,
    type: "product" as const,
    sku: p.sku,
    name: p.name,
    brand: p.brand,
    cas: p.cas,
    purity: p.purity,
    spec: p.spec,
    packSize: p.packSize,
    compareGroup: p.compareGroup,
    discountPercent,
    originalPrice: yuanLabel(p.priceFen),
    originalPriceFen: p.priceFen,
    salePrice: yuanLabel(saleFen),
    salePriceFen: saleFen,
    price: yuanLabel(saleFen),
    priceFen: saleFen,
    stock: p.stock,
    leadDays: p.leadDays,
    coldChain: p.coldChain,
    hazardous: p.hazardous,
    chemTags: p.chemTags || [],
    description: p.description,
    nameEn: p.nameEn || "",
  };
}

/** Attach official chem-list tags by CAS（轻量：单品/少量 CAS）. */
export async function withChemTags<T extends { cas?: string; chemTags?: string[] }>(product: T): Promise<T> {
  const cas = product.cas || "";
  if (!cas) return { ...product, chemTags: product.chemTags || [] };
  try {
    const { chemTagsForCas } = await import("@/lib/chem-hazard");
    const chemTags = await chemTagsForCas(cas);
    return { ...product, chemTags };
  } catch {
    return { ...product, chemTags: product.chemTags || [] };
  }
}

export function serializeTest(t: NonNullable<Awaited<ReturnType<typeof getTestService>>>) {
  const intakeSchemaId = getIntakeSchema(t.id)?.id || getIntakeSchema(t.code)?.id || null;
  return {
    id: t.id,
    type: "test" as const,
    code: t.code,
    name: t.name,
    method: t.method,
    sampleReq: t.sampleReq,
    turnaroundDays: t.turnaroundDays,
    reportType: t.reportType,
    price: yuanLabel(t.priceFen),
    priceFen: t.priceFen,
    description: t.description,
    intakeSchemaId,
  };
}

export type CartKind = "product" | "test";

async function resolveCartRef(
  refId: string,
  kindHint?: string,
): Promise<{ kind: CartKind; id: string }> {
  const hint = kindHint === "test" || kindHint === "product" ? kindHint : undefined;
  if (hint === "test") {
    const t = await getTestService(refId);
    if (!t) throw new Error("未找到检测项目");
    return { kind: "test", id: t.id };
  }
  if (hint === "product") {
    const p = await getProduct(refId);
    if (!p) throw new Error("未找到商品");
    return { kind: "product", id: p.id };
  }
  const p = await getProduct(refId);
  if (p) return { kind: "product", id: p.id };
  const t = await getTestService(refId);
  if (t) return { kind: "test", id: t.id };
  throw new Error("未找到可加购的试剂或检测项目");
}

export async function addToCart(userId: string, refId: string, quantity = 1, kindHint?: string) {
  const { kind, id } = await resolveCartRef(refId, kindHint);
  const qty = Math.max(1, quantity);
  const existing = await prisma.cartItem.findUnique({
    where: { userId_kind_refId: { userId, kind, refId: id } },
  });
  if (existing) {
    return prisma.cartItem.update({
      where: { id: existing.id },
      data: { quantity: existing.quantity + qty },
    });
  }
  return prisma.cartItem.create({
    data: { userId, kind, refId: id, quantity: qty },
  });
}

export async function updateCartQty(
  userId: string,
  refId: string,
  quantity: number,
  kindHint?: string,
) {
  const { kind, id } = await resolveCartRef(refId, kindHint);
  const qty = Math.max(0, Math.floor(quantity));
  if (qty === 0) {
    await prisma.cartItem.deleteMany({ where: { userId, kind, refId: id } });
    return null;
  }
  const existing = await prisma.cartItem.findUnique({
    where: { userId_kind_refId: { userId, kind, refId: id } },
  });
  if (existing) {
    return prisma.cartItem.update({ where: { id: existing.id }, data: { quantity: qty } });
  }
  return prisma.cartItem.create({ data: { userId, kind, refId: id, quantity: qty } });
}

export async function removeFromCart(userId: string, refId: string, kindHint?: string) {
  if (kindHint === "product" || kindHint === "test") {
    const { kind, id } = await resolveCartRef(refId, kindHint);
    await prisma.cartItem.deleteMany({ where: { userId, kind, refId: id } });
    return;
  }
  const p = await getProduct(refId);
  const t = await getTestService(refId);
  if (p) await prisma.cartItem.deleteMany({ where: { userId, kind: "product", refId: p.id } });
  if (t) await prisma.cartItem.deleteMany({ where: { userId, kind: "test", refId: t.id } });
  if (!p && !t) {
    await prisma.cartItem.deleteMany({
      where: { userId, OR: [{ refId }, { kind: "product", refId }, { kind: "test", refId }] },
    });
  }
}

export async function clearCart(userId: string) {
  await prisma.cartItem.deleteMany({ where: { userId } });
}

export async function listCart(userId: string) {
  const rows = await prisma.cartItem.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
  const items: Array<{
    id: string;
    kind: CartKind;
    refId: string;
    quantity: number;
    amount: string;
    amountFen: number;
    unitPriceFen: number;
    product?: ReturnType<typeof serializeProduct>;
    test?: ReturnType<typeof serializeTest>;
  }> = [];
  for (const row of rows) {
    if (row.kind === "test") {
      const t = await getTestService(row.refId);
      if (!t) continue;
      const test = serializeTest(t);
      const amountFen = test.priceFen * row.quantity;
      items.push({
        id: row.id,
        kind: "test",
        refId: test.id,
        quantity: row.quantity,
        amount: yuanLabel(amountFen),
        amountFen,
        unitPriceFen: test.priceFen,
        test,
      });
      continue;
    }
    const p = await getProduct(row.refId);
    if (!p) continue;
    const product = serializeProduct(p);
    const amountFen = product.priceFen * row.quantity;
    items.push({
      id: row.id,
      kind: "product",
      refId: product.id,
      quantity: row.quantity,
      amount: yuanLabel(amountFen),
      amountFen,
      unitPriceFen: product.priceFen,
      product,
    });
  }
  const freightItems = items.map((i) =>
    i.kind === "product" && i.product
      ? {
          kind: "product" as const,
          coldChain: i.product.coldChain,
          hazardous: i.product.hazardous,
        }
      : { kind: "test" as const },
  );
  const subtotalFen = items.reduce((s, i) => s + i.amountFen, 0);
  const detail = freightDetail(freightItems);
  const totals = quoteTotals(subtotalFen, detail.fen);
  return {
    items,
    count: items.reduce((s, i) => s + i.quantity, 0),
    productCount: items.filter((i) => i.kind === "product").reduce((s, i) => s + i.quantity, 0),
    testCount: items.filter((i) => i.kind === "test").reduce((s, i) => s + i.quantity, 0),
    subtotal: yuanLabel(totals.subtotalFen),
    freight: yuanLabel(totals.freightFen),
    freightNote: detail.note,
    tax: yuanLabel(totals.taxFen),
    total: yuanLabel(totals.totalFen),
  };
}

export async function checkoutCart(userId: string) {
  const cart = await listCart(userId);
  if (!cart.items.length) throw new Error("购物车是空的");
  return createOrUpdateQuote(
    userId,
    cart.items.map((i) => ({
      kind: i.kind,
      refId: i.refId,
      quantity: i.quantity,
    })),
  );
}

export async function cartCount(userId: string) {
  const rows = await prisma.cartItem.findMany({ where: { userId } });
  return rows.reduce((s, r) => s + r.quantity, 0);
}

export async function compareCart(userId: string) {
  const cart = await listCart(userId);
  const productLines = cart.items.filter((i) => i.kind === "product" && i.product);
  if (!productLines.length) {
    throw new Error(
      cart.testCount
        ? "购物车内暂无试剂耗材，检测服务不参与比价；可直接结算"
        : "购物车是空的",
    );
  }
  const { compareReagents } = await import("@/lib/compare");
  return compareReagents(
    productLines.map((i) => ({ query: i.product!.sku, quantity: i.quantity })),
    userId,
  );
}

export { searchKnowledge, listKnowledge };
export { DEMO_USER_ID };
