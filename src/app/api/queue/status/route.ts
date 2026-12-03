import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * 当前用户的排队/并发状态（对齐上游 `GET /v2/queue/status`）。
 *
 * 只读既有运行记录，不新建表：
 *   queued  = 自己名下 status=queued 的 AgentRun + Job
 *   running = 自己名下 status=running 的 AgentRun + Job
 *
 * `position` 恒为 null：本进程没有全局 FIFO 调度器，拿不到可比较的位次，
 * 与其编一个数字，不如诚实地说「没有排队位次这个概念」。响应里只有计数，
 * 不带任何他人（或自己的）id、项目名、邮箱 —— 计数按 userId 过滤后就地相加。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const [runQueued, runRunning, jobQueued, jobRunning] = await Promise.all([
    prisma.agentRun.count({ where: { userId, status: "queued" } }),
    prisma.agentRun.count({ where: { userId, status: "running" } }),
    prisma.job.count({ where: { userId, status: "queued" } }),
    prisma.job.count({ where: { userId, status: "running" } }),
  ]);

  return NextResponse.json(
    {
      queued: runQueued + jobQueued,
      running: runRunning + jobRunning,
      position: null,
      sources: {
        agentRuns: { queued: runQueued, running: runRunning },
        jobs: { queued: jobQueued, running: jobRunning },
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
