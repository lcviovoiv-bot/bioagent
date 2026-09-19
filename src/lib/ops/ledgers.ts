import { prisma } from "@/lib/db";
import { LEDGER_KINDS } from "@/lib/ops/ledger-labels";

export { LEDGER_KIND_LABEL, LEDGER_KINDS } from "@/lib/ops/ledger-labels";

export async function listOpsLedgers(input: {
  kind?: string;
  q?: string;
  take?: number;
  skip?: number;
}) {
  const take = Math.min(Math.max(input.take ?? 40, 1), 100);
  const skip = Math.max(input.skip ?? 0, 0);
  const q = input.q?.trim();
  const kind = input.kind?.trim() && LEDGER_KINDS.includes(input.kind.trim()) ? input.kind.trim() : undefined;

  const where = {
    ...(kind ? { kind } : {}),
    ...(q
      ? {
          OR: [
            { id: { contains: q } },
            { note: { contains: q } },
            { billId: { contains: q } },
            { user: { phone: { contains: q } } },
            { user: { nickname: { contains: q } } },
            { user: { orgName: { contains: q } } },
          ],
        }
      : {}),
  };

  const [ledgers, total] = await Promise.all([
    prisma.walletLedger.findMany({
      where,
      include: {
        user: { select: { id: true, phone: true, nickname: true, orgName: true } },
      },
      orderBy: { createdAt: "desc" },
      take,
      skip,
    }),
    prisma.walletLedger.count({ where }),
  ]);

  return { ledgers, total };
}
