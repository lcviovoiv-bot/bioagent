import { prisma } from "@/lib/db";

export async function listOpsJobs(input: {
  status?: string;
  q?: string;
  take?: number;
  skip?: number;
}) {
  const take = Math.min(Math.max(input.take ?? 40, 1), 100);
  const skip = Math.max(input.skip ?? 0, 0);
  const q = input.q?.trim();
  const status = input.status?.trim() || undefined;

  const where = {
    ...(status ? { status } : {}),
    ...(q
      ? {
          OR: [
            { id: { contains: q } },
            { pipelineId: { contains: q } },
            { user: { phone: { contains: q } } },
            { user: { nickname: { contains: q } } },
          ],
        }
      : {}),
  };

  const [jobs, total] = await Promise.all([
    prisma.job.findMany({
      where,
      include: {
        bill: true,
        user: { select: { phone: true, nickname: true } },
      },
      orderBy: { createdAt: "desc" },
      take,
      skip,
    }),
    prisma.job.count({ where }),
  ]);

  return { jobs, total };
}
