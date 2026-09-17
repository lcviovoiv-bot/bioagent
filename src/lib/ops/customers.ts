import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";

export type CustomerListItem = {
  id: string;
  phone: string;
  nickname: string;
  orgName: string;
  contactName: string;
  createdAt: Date;
  wallet: { availableFen: number; frozenFen: number } | null;
  _count: { jobs: number; payments: number; rechargeOrders: number };
};

export async function listCustomers(input: {
  q?: string;
  take?: number;
  skip?: number;
}): Promise<{ users: CustomerListItem[]; total: number }> {
  const take = Math.min(Math.max(input.take ?? 30, 1), 100);
  const skip = Math.max(input.skip ?? 0, 0);
  const q = (input.q || "").trim();

  const where: Prisma.UserWhereInput = q
    ? {
        OR: [
          { phone: { contains: q } },
          { nickname: { contains: q } },
          { contactName: { contains: q } },
          { orgName: { contains: q } },
          { id: { equals: q } },
        ],
      }
    : {};

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      skip,
      select: {
        id: true,
        phone: true,
        nickname: true,
        orgName: true,
        contactName: true,
        createdAt: true,
        wallet: { select: { availableFen: true, frozenFen: true } },
        _count: { select: { jobs: true, payments: true, rechargeOrders: true } },
      },
    }),
  ]);

  return { users, total };
}

export async function getCustomerDetail(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      phone: true,
      nickname: true,
      avatar: true,
      orgName: true,
      department: true,
      contactName: true,
      createdAt: true,
      wallet: true,
      _count: {
        select: {
          jobs: true,
          payments: true,
          rechargeOrders: true,
          bills: true,
          projects: true,
          datasets: true,
        },
      },
    },
  });
  if (!user) return null;

  const [ledger, payments, rechargeOrders, bills, recentJobs] = await Promise.all([
    prisma.walletLedger.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.paymentOrder.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.rechargeOrder.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.taskBill.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 40,
      include: { job: { select: { id: true, pipelineId: true, status: true } } },
    }),
    prisma.job.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        pipelineId: true,
        status: true,
        createdAt: true,
        endedAt: true,
      },
    }),
  ]);

  return { user, ledger, payments, rechargeOrders, bills, recentJobs };
}

export async function listCustomerOrders(input: {
  userId: string;
  kind?: "payment" | "recharge" | "bill" | "all";
  status?: string;
  take?: number;
}) {
  const take = Math.min(Math.max(input.take ?? 40, 1), 100);
  const status = (input.status || "").trim() || undefined;
  const kind = input.kind || "all";

  const [payments, rechargeOrders, bills] = await Promise.all([
    kind === "all" || kind === "payment"
      ? prisma.paymentOrder.findMany({
          where: { userId: input.userId, ...(status ? { status } : {}) },
          orderBy: { createdAt: "desc" },
          take,
        })
      : Promise.resolve([]),
    kind === "all" || kind === "recharge"
      ? prisma.rechargeOrder.findMany({
          where: { userId: input.userId, ...(status ? { status } : {}) },
          orderBy: { createdAt: "desc" },
          take,
        })
      : Promise.resolve([]),
    kind === "all" || kind === "bill"
      ? prisma.taskBill.findMany({
          where: { userId: input.userId, ...(status ? { status } : {}) },
          orderBy: { createdAt: "desc" },
          take,
          include: { job: { select: { id: true, pipelineId: true, status: true } } },
        })
      : Promise.resolve([]),
  ]);

  return { payments, rechargeOrders, bills };
}
