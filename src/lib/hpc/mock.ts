import type { AdapterStatus, HpcAdapter, SubmitRequest } from "@/lib/hpc/types";

type Rec = { req: SubmitRequest; started: number; cancelled: boolean; doneAt?: number };

const store = new Map<string, Rec>();

export class MockHpcAdapter implements HpcAdapter {
  name = "mock" as const;

  async submit(req: SubmitRequest) {
    const externalId = `mock-${req.jobId}`;
    store.set(externalId, { req, started: Date.now(), cancelled: false });
    return { externalId };
  }

  async status(externalId: string): Promise<AdapterStatus> {
    const rec = store.get(externalId);
    if (!rec) return { externalId, status: "failed", elapsedSec: 0, logTail: "unknown job" };
    if (rec.cancelled) {
      return { externalId, status: "cancelled", elapsedSec: elapsed(rec), logTail: rec.req.pipelineId + " cancelled" };
    }
    const sec = elapsed(rec);
    const finishAfter = rec.req.pipelineId === "plot-agent-v1" ? 1 : 4;
    if (sec >= finishAfter) {
      rec.doneAt = rec.doneAt ?? Date.now();
      return {
        externalId,
        status: "completed",
        elapsedSec: finishAfter,
        logTail: `[mock] ${rec.req.pipelineId} completed in ${finishAfter}s\n`,
      };
    }
    return {
      externalId,
      status: "running",
      elapsedSec: sec,
      logTail: `[mock] running ${rec.req.pipelineId} elapsed=${sec}s\n`,
    };
  }

  async cancel(externalId: string) {
    const rec = store.get(externalId);
    if (rec) rec.cancelled = true;
  }
}

function elapsed(rec: Rec) {
  return Math.max(1, Math.round(((rec.doneAt ?? Date.now()) - rec.started) / 1000));
}

export const mockAdapter = new MockHpcAdapter();
