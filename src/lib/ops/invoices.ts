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
            { invoiceNumber: { contains: q } },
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
        items: true,
      },
      orderBy: { createdAt: "desc" },
      take,
      skip,
    }),
    prisma.invoiceRequest.count({ where }),
  ]);

  return { requests, total };
}
