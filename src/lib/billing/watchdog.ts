import { runtimeWatchdogDatabase, runtimeWatchdogIntent } from "@/lib/billing/runtime-watchdog";
import { prisma } from "@/lib/db";
import { closeJobBill } from "@/lib/billing/plan-confirm-freeze";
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
  // List polling is the production poller for Tianhe jobs. A previous tick can
  // mark a job failed from the adapter without closing its bill; heal those,
  // and confirming plans whose confirm was interrupted, before looking at
  // still-active work. Scoped ticks (syncJob) only close that job's bill so
  // they don't revert an unrelated in-flight approve.
  try {
    const { finalizeOpenTerminalBills, recoverStuckConfirmations } = await import("@/lib/hpc/jobs");
    // The generic terminal sweep can close bills. Exclude persisted runtime
    // bindings and ambiguous runtime hints before invoking it per job.
    const terminal = await prisma.job.findMany({where:{...(jobId ? {id:jobId} : {}),status:{in:["failed","cancelled","completed","paused_forfeit"]},bill:{is:{status:"running"}}},select:{id:true,updatedAt:true},take:jobId ? 1 : 25,orderBy:{updatedAt:"asc"}});
    for (const candidate of terminal) {
      try {
        if (await runtimeWatchdogIntent(runtimeWatchdogDatabase(prisma),candidate.id,false) === "ordinary") await finalizeOpenTerminalBills(candidate.id);
      } catch { /* unknown binding or schema: retain funds */ }
      // Retained/failed closes must not permanently occupy the oldest batch.
      // Do not overwrite a concurrent update or change execution timestamps.
      await prisma.job.updateMany({where:{id:candidate.id,updatedAt:candidate.updatedAt,bill:{is:{status:"running"}}},data:{updatedAt:new Date()}});
    }
    if (!jobId) await recoverStuckConfirmations();
  } catch (error) {
    console.error("[watchdog] terminal sweep failed", error);
  }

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
    // Classify before adapter status/cancel: either may trigger generic close.
    let route: "ordinary"|"pending"|"blocked";
    try { route = await runtimeWatchdogIntent(runtimeWatchdogDatabase(prisma),job.id,false); }
    catch { results.push({jobId:job.id,action:"runtime_binding_unknown"}); continue; }
    if (route !== "ordinary") {
      if (route === "blocked") { results.push({jobId:job.id,action:"runtime_binding_unknown"}); continue; }
      const elapsedSec=job.startedAt ? Math.max(1,Math.round((Date.now()-job.startedAt.getTime())/1000)) : 1;
      const current=accruedFen({cpus:job.cpus,elapsedSec,tokenFen:job.bill.tokenFen,forceAccruedFen:job.forceAccruedFen});
      if (current >= job.bill.frozenFen) {
        try { route=await runtimeWatchdogIntent(runtimeWatchdogDatabase(prisma),job.id,true); }
        catch { route="blocked"; }
      }
      results.push({jobId:job.id,action:route === "blocked" ? "runtime_binding_unknown" : "runtime_pending"});
      continue;
    }
    const adapter = getAdapter(job.adapter);
    let elapsedSec = 1;
    let adapterStatus = job.status;
    if (job.externalId) {
      try {
        const st = await adapter.status(job.externalId);
        elapsedSec = Math.max(1, st.elapsedSec);
        adapterStatus = st.status;
        // Terminal adapter states must close the bill here. Leaving status=failed
        // with a running bill (and endedAt null) is how freezes outlived jobs:
        // GET /api/jobs polls the watchdog, while finalize used to run only on
        // GET /api/jobs/[id].
        if (st.status === "failed" || st.status === "cancelled") {
          await prisma.job.update({
            where: { id: job.id },
            data: {
              logTail: st.logTail,
              status: st.status,
              error: job.error || st.status,
              endedAt: job.endedAt ?? new Date(),
            },
          });
          try {
            const { finalizeTerminalJob } = await import("@/lib/hpc/jobs");
            const fresh = await prisma.job.findUnique({
              where: { id: job.id },
              include: { bill: true, plan: true },
            });
            if (fresh) await finalizeTerminalJob(fresh);
            results.push({ jobId: job.id, action: st.status });
          } catch {
            results.push({ jobId: job.id, action: "finalize_failed" });
          }
          continue;
        }
        await prisma.job.update({
          where: { id: job.id },
          data: { logTail: st.logTail, status: st.status === "completed" ? job.status : st.status },
        });
      } catch {
        elapsedSec = job.startedAt ? Math.max(1, Math.round((Date.now() - job.startedAt.getTime()) / 1000)) : 1;
      }
    }

    const current = accruedFen({
      cpus: job.cpus,
      elapsedSec,
      tokenFen: job.bill.tokenFen,
      forceAccruedFen: job.forceAccruedFen,
    });
    const meta = parseWorkflowMeta(job.workflowMetaJson);
    const controlOwned =
      job.bill.billingAuthority === "control" || meta.billingAuthority === "control" || meta.controlBilled === true;
    // Go freezes never lived in the Prisma wallet. Do not credit availableFen here.
    if (controlOwned) {
      if (current >= job.bill.frozenFen) {
        try {
          await adapter.cancel(job.externalId);
        } catch {
          /* ignore */
        }
        try {
          await closeJobBill({
            billId: job.bill.id,
            jobId: job.id,
            workflowMetaJson: job.workflowMetaJson,
            actualFen: current,
            note: "watchdog 熔断",
            mode: "forfeit",
          });
          await prisma.job.update({
            where: { id: job.id },
            data: { status: "paused_forfeit", endedAt: new Date(), logTail: job.logTail + "\n[watchdog] 欠费熔断，已保护现场\n" },
          });
          results.push({ jobId: job.id, action: "paused_forfeit" });
        } catch {
          results.push({ jobId: job.id, action: "control_forfeit_failed" });
        }
        continue;
      }
      results.push({ jobId: job.id, action: "control_billing" });
      continue;
    }

    const wallet = await prisma.userWallet.findUnique({ where: { userId: job.userId } });
    if (!wallet) continue;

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
