import type { AdapterStatus, HpcAdapter, JobStatus, SubmitRequest } from "@/lib/hpc/types";
import { biomasterExecute, biomasterStatus, biomasterStop } from "@/lib/biomaster/client";

function mapStatus(s: string): JobStatus {
  if (s === "completed" || s === "planned") return s === "planned" ? "running" : "completed";
  if (s === "failed") return "failed";
  if (s === "cancelled") return "cancelled";
  return "running";
}

export const biomasterAdapter: HpcAdapter = {
  name: "biomaster",

  async submit(req: SubmitRequest) {
    const params = req.params || {};
    const taskId = String(params.taskId || req.jobId.replace(/^job_/, "bm")).slice(0, 24);
    const files = Array.isArray(params.files) ? (params.files as string[]) : [];
    const goal = String(params.goal || "run the confirmed BioMaster analysis plan");
    const started = await biomasterExecute({
      taskId,
      files,
      goal,
      workDir: req.workDir,
    });
    return { externalId: started.externalId };
  },

  async status(externalId: string): Promise<AdapterStatus> {
    const st = await biomasterStatus(externalId);
    const extra = (st.steps || [])
      .map((s) => `step ${s.step}: ${s.stats === true ? "ok" : s.stats === false ? "fail" : "pending"} ${s.analyze || ""}`)
      .join("\n");
    return {
      externalId,
      status: mapStatus(st.status),
      elapsedSec: Math.max(1, st.elapsedSec),
      logTail: [st.logTail, extra, st.error].filter(Boolean).join("\n"),
    };
  },

  async cancel(externalId: string) {
    await biomasterStop(externalId);
  },
};
