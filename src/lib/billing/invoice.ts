import { prisma } from "@/lib/db";
import { validateInvoiceProfile, type InvoiceProfileInput } from "@/lib/billing/invoice-profile";
import { isVerifiedInvoicePaymentLink, paymentOrderIdFromRechargeOrderId } from "@/lib/billing/payment-recharge-link";
import { sandboxPaymentsEnabled } from "@/lib/payments/orders";
import {
  InvoiceError,
  assertCanAllocate,
  remainingInvoiceableFen,
} from "@/lib/billing/invoice-rules";
import { taxControl } from "@/lib/billing/tax-control";

const orderWithAllocations = {
  invoiceItems: { include: { request: { select: { status: true } } } },
} as const;

function allocationsOf(order: {
  invoiceItems: { amountFen: number; request: { status: string } }[];
}) {
  return order.invoiceItems.map((item) => ({
    amountFen: item.amountFen,
    status: item.request.status,
  }));
}

async function findVerifiedInvoicePayments(
  tx: Pick<typeof prisma, "paymentOrder">,
  orders: { id: string; userId: string; amountFen: number; status: string }[],
) {
  const paymentOrderIds = orders.flatMap((order) => {
    const id = paymentOrderIdFromRechargeOrderId(order.id);
    return id ? [id] : [];
  });
  const payments = paymentOrderIds.length
    ? await tx.paymentOrder.findMany({
        where: { id: { in: paymentOrderIds } },
        select: { id: true, userId: true, amountFen: true, status: true, paymentMode: true, providerOrderId: true, providerTxnKey: true, paidAt: true },
      })
    : [];
  const paymentById = new Map(payments.map((payment) => [payment.id, payment]));
  return new Map(orders.map((order) => {
    const id = paymentOrderIdFromRechargeOrderId(order.id);
    const payment = id ? paymentById.get(id) : undefined;
    return [order.id, Boolean(payment && isVerifiedInvoicePaymentLink(order, payment))];
  }));
}

const verifiedPaymentRequiredMessage = "仅已核验的真实支付订单可在线开票；历史或沙箱充值请联系人工支持";

export function toInvoiceableOrder<
  T extends {
    amountFen: number;
    invoiceItems: { amountFen: number; request: { status: string } }[];
  },
>(order: T) {
  const remainingFen = remainingInvoiceableFen(order.amountFen, allocationsOf(order));
  return { ...order, remainingFen, invoicedFen: order.amountFen - remainingFen };
}

export async function listInvoiceDashboard(userId: string) {
  const [profiles, orders, requests] = await Promise.all([
    prisma.invoiceProfile.findMany({
      where: { userId },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    }),
    prisma.rechargeOrder.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      include: orderWithAllocations,
    }),
    prisma.invoiceRequest.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      include: { items: true },
    }),
  ]);
  const paymentOrderIds = [...new Set(orders.flatMap((order) => {
    const id = paymentOrderIdFromRechargeOrderId(order.id);
    return id ? [id] : [];
  }))];
  const payments = paymentOrderIds.length
    ? await prisma.paymentOrder.findMany({
        where: { id: { in: paymentOrderIds } },
        select: { id: true, userId: true, amountFen: true, status: true, paymentMode: true, providerOrderId: true, providerTxnKey: true, paidAt: true },
      })
    : [];
  const paymentById = new Map(payments.map((payment) => [payment.id, payment]));
  return {
    profiles,
    orders: orders.map((order) => {
      const available = toInvoiceableOrder(order);
      const paymentOrderId = paymentOrderIdFromRechargeOrderId(order.id);
      const payment = paymentOrderId ? paymentById.get(paymentOrderId) : undefined;
      const verified = Boolean(payment && isVerifiedInvoicePaymentLink(order, payment));
      return {
        ...available,
        remainingFen: verified ? available.remainingFen : 0,
        invoiceEligibility: verified ? "verified" : order.status !== "completed" ? "not_paid" : paymentOrderId ? "unverified" : "legacy",
      };
    }),
    requests,
  };
}

export async function upsertInvoiceProfile(userId: string, input: InvoiceProfileInput, id?: string) {
  const data = validateInvoiceProfile(input);
  return prisma.$transaction(async (tx) => {
    if (id) {
      const existing = await tx.invoiceProfile.findFirst({ where: { id, userId } });
      if (!existing) throw new InvoiceError("开票信息不存在");
    }
    if (data.isDefault) {
      await tx.invoiceProfile.updateMany({ where: { userId }, data: { isDefault: false } });
    }
    if (id) {
      return tx.invoiceProfile.update({
        where: { id },
        data: { ...data, isDefault: data.isDefault },
      });
    }
    const count = await tx.invoiceProfile.count({ where: { userId } });
    return tx.invoiceProfile.create({
      data: { ...data, userId, isDefault: data.isDefault || count === 0 },
    });
  });
}

export async function deleteInvoiceProfile(userId: string, id: string) {
  const existing = await prisma.invoiceProfile.findFirst({ where: { id, userId } });
  if (!existing) throw new InvoiceError("开票信息不存在");
  await prisma.invoiceProfile.delete({ where: { id } });
  return { ok: true };
}

/**
 * Sandbox-paid recharges are not real revenue. When sandbox money is live in a
 * production deployment, invoice requests must be rejected outright: real
 * invoices may only be issued against real provider callbacks.
 */
export function sandboxInvoicingBlocked(): boolean {
  return process.env.NODE_ENV === "production" && sandboxPaymentsEnabled();
}

export async function submitInvoiceRequest(input: {
  userId: string;
  profileId: string;
  items: { rechargeOrderId: string; amountFen: number }[];
  userNote?: string;
}) {
  if (sandboxInvoicingBlocked()) {
    throw new InvoiceError("沙箱支付充值不可开票：生产环境需接入真实支付回调后方可开票");
  }
  const items = input.items.map((item) => ({
    rechargeOrderId: item.rechargeOrderId,
    amountFen: item.amountFen,
  }));
  if (items.length === 0) throw new InvoiceError("请选择至少一笔充值订单");
  const ids = items.map((item) => item.rechargeOrderId);
  if (new Set(ids).size !== ids.length) throw new InvoiceError("同一充值订单不能重复选择");

  return prisma.$transaction(async (tx) => {
    const profile = await tx.invoiceProfile.findFirst({
      where: { id: input.profileId, userId: input.userId },
    });
    if (!profile) throw new InvoiceError("开票信息不存在");

    const orders = await tx.rechargeOrder.findMany({
      where: { id: { in: ids }, userId: input.userId },
      include: orderWithAllocations,
    });
    if (orders.length !== ids.length) throw new InvoiceError("充值订单不存在或无权开票");
    const verifiedPayments = await findVerifiedInvoicePayments(tx, orders);

    for (const item of items) {
      const order = orders.find((row) => row.id === item.rechargeOrderId)!;
      if (order.status !== "completed") throw new InvoiceError("仅已完成的充值订单可开票");
      if (!verifiedPayments.get(order.id)) throw new InvoiceError(verifiedPaymentRequiredMessage);
      assertCanAllocate({
        orderAmountFen: order.amountFen,
        allocations: allocationsOf(order),
        requestFen: item.amountFen,
      });
    }

    const amountFen = items.reduce((sum, item) => sum + item.amountFen, 0);
    return tx.invoiceRequest.create({
      data: {
        userId: input.userId,
        profileId: profile.id,
        amountFen,
        status: "pending",
        invoiceType: profile.invoiceType,
        titleSnapshot: profile.title,
        taxIdSnapshot: profile.taxId,
        emailSnapshot: profile.email,
        extraSnapshot: JSON.stringify({
          companyAddress: profile.companyAddress,
          companyPhone: profile.companyPhone,
          bankName: profile.bankName,
          bankAccount: profile.bankAccount,
        }),
        userNote: (input.userNote || "").trim(),
        items: { create: items },
      },
      include: { items: true },
    });
  });
}

export async function fulfillInvoiceRequest(input: {
  requestId: string;
  action: "issue" | "reject";
  invoiceNumber?: string;
  invoiceUrl?: string;
  adminNote?: string;
}) {
  const adminNote = (input.adminNote || "").trim();
  if (input.action === "reject" && !adminNote) throw new InvoiceError("驳回请填写原因");
  return prisma.$transaction(async (tx) => {
    const request = await tx.invoiceRequest.findUnique({
      where: { id: input.requestId },
      include: { items: { include: { rechargeOrder: { select: { id: true, userId: true, amountFen: true, status: true } } } } },
    });
    if (!request) throw new InvoiceError("申请不存在");
    if (request.status !== "pending") throw new InvoiceError("仅待开票申请可处理");

    if (input.action === "reject") {
      const changed = await tx.invoiceRequest.updateMany({
        where: { id: request.id, status: "pending" },
        data: { status: "rejected", adminNote },
      });
      if (changed.count !== 1) throw new InvoiceError("申请状态已变化，请刷新后重试");
      return tx.invoiceRequest.findUniqueOrThrow({ where: { id: request.id } });
    }

    const verifiedPayments = await findVerifiedInvoicePayments(tx, request.items.map((item) => item.rechargeOrder));
    if (request.items.reduce((sum, item) => sum + item.amountFen, 0) !== request.amountFen) {
      throw new InvoiceError("申请金额与订单分配不一致");
    }
    for (const item of request.items) {
      if (item.requestId !== request.id || item.rechargeOrder.userId !== request.userId || item.amountFen <= 0 ||
          item.amountFen > item.rechargeOrder.amountFen || item.rechargeOrder.status !== "completed" ||
          !verifiedPayments.get(item.rechargeOrder.id)) {
        throw new InvoiceError(verifiedPaymentRequiredMessage);
      }
    }

    // The current provider is a local manual-entry stub. If a real tax provider
    // is added later, its external call must not be placed inside this transaction.
    const stub = await taxControl.issue({
      requestId: request.id,
      title: request.titleSnapshot,
      taxId: request.taxIdSnapshot,
      amountFen: request.amountFen,
      invoiceType: request.invoiceType,
    });
    const invoiceNumber = (input.invoiceNumber || stub.invoiceNumber).trim();
    if (!invoiceNumber) throw new InvoiceError("请填写发票号码");
    const changed = await tx.invoiceRequest.updateMany({
      where: { id: request.id, status: "pending" },
      data: {
        status: "issued",
        invoiceNumber,
        invoiceUrl: (input.invoiceUrl || stub.invoiceUrl).trim(),
        adminNote,
        issuedAt: new Date(),
      },
    });
    if (changed.count !== 1) throw new InvoiceError("申请状态已变化，请刷新后重试");
    return tx.invoiceRequest.findUniqueOrThrow({ where: { id: request.id } });
  });
}
/** Record that the operator manually sent the issued invoice using an external email client. */
export async function recordManualInvoiceEmailSent(requestId: string, adminUserId: string) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.invoiceRequest.findUnique({ where: { id: requestId }, select: { id: true, userId: true, status: true, emailSnapshot: true } });
    if (!request) throw new InvoiceError("申请不存在");
    if (request.status !== "issued") throw new InvoiceError("仅已开具发票可登记邮件发送");
    if (!request.emailSnapshot.trim()) throw new InvoiceError("申请未留收票邮箱");
    const existingAudit = await tx.opsAudit.findFirst({
      where: { action: "invoice.email_sent", note: request.id },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    if (existingAudit) return { id: request.id, emailSentAt: existingAudit.createdAt };
    const audit = await tx.opsAudit.create({
      data: { adminUserId, targetUserId: request.userId, action: "invoice.email_sent", note: request.id },
      select: { createdAt: true },
    });
    return { id: request.id, emailSentAt: audit.createdAt };
  });
}
