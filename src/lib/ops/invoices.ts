import { prisma } from "@/lib/db";
import { isInvoiceStatus } from "@/lib/billing/invoice-rules";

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
              select: { id: true, amountFen: true, status: true, note: true, createdAt: true, paidAt: true },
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
      emailSentAt: latestEmailByRequest.get(request.id)?.createdAt ?? null,
      emailSentBy: latestEmailByRequest.get(request.id)?.admin.username ?? null,
    })),
    total,
  };
}
