import { prisma } from "@/lib/db";
import { isInvoiceStatus } from "@/lib/billing/invoice-rules";
import { isVerifiedInvoicePaymentLink, paymentOrderIdFromRechargeOrderId } from "@/lib/billing/payment-recharge-link";

export async function listOpsInvoices(input: {
  status?: string;
  q?: string;
  take?: number;
  skip?: number;
}) {
  const take = Math.min(Math.max(input.take ?? 40, 1), 100);
  const skip = Math.max(input.skip ?? 0, 0);
  const q = input.q?.trim();
  const status = input.status && isInvoiceStatus(input.status) ? input.status : undefined;

  const where = {
    ...(status ? { status } : {}),
    ...(q
      ? {
          OR: [
            { id: { contains: q } },
            { titleSnapshot: { contains: q } },
            { taxIdSnapshot: { contains: q } },
            { emailSnapshot: { contains: q } },
            { extraSnapshot: { contains: q } },
            { invoiceNumber: { contains: q } },
            { items: { some: { rechargeOrderId: { contains: q } } } },
            { user: { phone: { contains: q } } },
            { user: { nickname: { contains: q } } },
            { user: { orgName: { contains: q } } },
          ],
        }
      : {}),
  };

  const [requests, total] = await Promise.all([
    prisma.invoiceRequest.findMany({
      where,
      include: {
        user: { select: { phone: true, nickname: true, orgName: true } },
        items: {
          include: {
            rechargeOrder: {
              select: { id: true, userId: true, amountFen: true, status: true, note: true, createdAt: true, paidAt: true },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take,
      skip,
    }),
    prisma.invoiceRequest.count({ where }),
  ]);

  const requestIds = requests.map((request) => request.id);
  const paymentOrderIds = [...new Set(requests.flatMap((request) =>
    request.items.flatMap((item) => {
      const id = paymentOrderIdFromRechargeOrderId(item.rechargeOrderId);
      return id ? [id] : [];
    }),
  ))];
  const paymentOrders = paymentOrderIds.length
    ? await prisma.paymentOrder.findMany({
        where: { id: { in: paymentOrderIds } },
        select: {
          id: true,
          userId: true,
          amountFen: true,
          status: true,
          paymentMode: true,
          channel: true,
          instrument: true,
          providerOrderId: true,
          providerTxnKey: true,
          paidAt: true,
        },
      })
    : [];
  const paymentById = new Map(paymentOrders.map((payment) => [payment.id, payment]));
  const emailEvents = requestIds.length
    ? await prisma.opsAudit.findMany({
        where: {
          action: "invoice.email_sent",
          note: { in: requestIds },
        },
        orderBy: { createdAt: "desc" },
        select: { note: true, createdAt: true, admin: { select: { username: true } } },
      })
    : [];
  const latestEmailByRequest = new Map<string, (typeof emailEvents)[number]>();
  for (const event of emailEvents) {
    if (!latestEmailByRequest.has(event.note)) latestEmailByRequest.set(event.note, event);
  }
  return {
    requests: requests.map((request) => ({
      ...request,
      items: request.items.map((item) => {
        const paymentOrderId = paymentOrderIdFromRechargeOrderId(item.rechargeOrderId);
        const paymentOrder = paymentOrderId ? paymentById.get(paymentOrderId) : undefined;
        const verified = paymentOrder ? isVerifiedInvoicePaymentLink(item.rechargeOrder, paymentOrder) : false;
        return {
          ...item,
          paymentLinkStatus: !paymentOrderId ? "legacy" : verified ? "verified" : "unverified",
          paymentOrder: verified ? paymentOrder : null,
        };
      }),
      emailSentAt: latestEmailByRequest.get(request.id)?.createdAt ?? null,
      emailSentBy: latestEmailByRequest.get(request.id)?.admin.username ?? null,
    })),
    total,
  };
}
