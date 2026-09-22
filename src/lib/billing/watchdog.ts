import { prisma } from "@/lib/db";
import { forfeitBill } from "@/lib/billing/wallet";
import { getAdapter } from "@/lib/hpc/adapter";
import { coreHourFen } from "@/lib/money";
import { parseWorkflowMeta } from "@/lib/workflow/stages";

export function accruedFen(input: {
  cpus: number;
  elapsedSec: number;
  tokenFen: number;
  forceAccruedFen?: number;
}) {
  if (input.forceAccruedFen && input.forceAccruedFen > 0) return input.forceAccruedFen + input.tokenFen;
  return coreHourFen(input.cpus, input.elapsedSec) + input.tokenFen;
}

export async function tickWatchdog(jobId?: string) {
  const jobs = await prisma.job.findMany({
    where: {
      status: { in: ["queued", "running", "staging_out"] },
      ...(jobId ? { id: jobId } : {}),
    },
    include: { bill: true },
  });

  const results: { jobId: string; action: string }[] = [];
  for (const job of jobs) {
    if (!job.bill) continue;
    const adapter = getAdapter(job.adapter);
    let elapsedSec = 1;
    let adapterStatus = job.status;
    if (job.externalId) {
      try {
        const st = await adapter.status(job.externalId);
        elapsedSec = Math.max(1, st.elapsedSec);
        adapterStatus = st.status;
        await prisma.job.update({
          where: { id: job.id },
          data: { logTail: st.logTail, status: st.status === "completed" ? job.status : st.status },
        });
      } catch {
        elapsedSec = job.startedAt ? Math.max(1, Math.round((Date.now() - job.startedAt.getTime()) / 1000)) : 1;
      }
    }

    // Go-proxy freezes are not in the Prisma wallet. Forfeiting locally would
    // credit availableFen for a freeze that never happened here.
    if (parseWorkflowMeta(job.workflowMetaJson).billingAuthority === "control") {
      results.push({ jobId: job.id, action: "control_billing" });
      continue;
    }

    const wallet = await prisma.userWallet.findUnique({ where: { userId: job.userId } });
    if (!wallet) continue;
    const current = accruedFen({
      cpus: job.cpus,
      elapsedSec,
      tokenFen: job.bill.tokenFen,
      forceAccruedFen: job.forceAccruedFen,
    });

    // Trip at the prepaid freeze cap so availableFen is never drained to zero.
    if (current >= job.bill.frozenFen) {
      try {
        await adapter.cancel(job.externalId);
      } catch {
        /* ignore */
      }
      await prisma.job.update({
        where: { id: job.id },
        data: { status: "paused_forfeit", endedAt: new Date(), logTail: job.logTail + "\n[watchdog] 欠费熔断，已保护现场\n" },
      });
      await prisma.taskBill.update({
        where: { id: job.bill.id },
        data: { computeFen: current - job.bill.tokenFen, actualFen: current },
      });
      await forfeitBill({ billId: job.bill.id, actualFen: current, note: "watchdog 熔断" });
      results.push({ jobId: job.id, action: "paused_forfeit" });
      continue;
    }

    if (adapterStatus === "completed" || adapterStatus === "failed" || adapterStatus === "cancelled") {
      results.push({ jobId: job.id, action: adapterStatus });
    }
  }
  return results;
}
