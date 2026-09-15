import type { AdapterStatus, HpcAdapter, SubmitRequest } from "@/lib/hpc/types";
import { loadAdapterRec, liveAdapterRecs, saveAdapterRec, type StoredAdapterRec } from "@/lib/hpc/state-store";

type Rec = StoredAdapterRec;

const live = liveAdapterRecs;

async function persist(rec: Rec) {
  live.set(rec.externalId, rec);
  await saveAdapterRec(rec);
}

export class MockHpcAdapter implements HpcAdapter {
  name = "mock" as const;

  async submit(req: SubmitRequest) {
    const externalId = `mock-${req.jobId}`;
    const rec: Rec = {
      externalId,
      req,
      started: Date.now(),
      cancelled: false,
      status: "running",
      log: `[mock] submit ${req.pipelineId}\n`,
      elapsedSec: 1,
    };
    await persist(rec);
    return { externalId };
  }

  private async hydrate(externalId: string): Promise<Rec | null> {
    const mem = live.get(externalId);
    if (mem) return mem;
    const disk = await loadAdapterRec(externalId);
    if (!disk) return null;
    live.set(externalId, disk);
    return disk;
  }

  async status(externalId: string): Promise<AdapterStatus> {
    const rec = await this.hydrate(externalId);
    if (!rec) return { externalId, status: "failed", elapsedSec: 0, logTail: "unknown job" };
    if (rec.cancelled) {
      rec.status = "cancelled";
      const out = { externalId, status: "cancelled" as const, elapsedSec: elapsed(rec), logTail: rec.req.pipelineId + " cancelled" };
      await persist(rec);
      return out;
    }
    const sec = elapsed(rec);
    const finishAfter = rec.req.pipelineId === "plot-agent-v1" ? 1 : 4;
    if (sec >= finishAfter) {
      rec.doneAt = rec.doneAt ?? Date.now();
      rec.status = "completed";
      rec.elapsedSec = finishAfter;
      await persist(rec);
      return {
        externalId,
        status: "completed",
        elapsedSec: finishAfter,
        logTail: `[mock] ${rec.req.pipelineId} completed in ${finishAfter}s\n`,
      };
    }
    rec.status = "running";
    rec.elapsedSec = sec;
    await persist(rec);
    return {
      externalId,
      status: "running",
      elapsedSec: sec,
      logTail: `[mock] running ${rec.req.pipelineId} elapsed=${sec}s\n`,
    };
  }

  async cancel(externalId: string) {
    const rec = await this.hydrate(externalId);
    if (rec) {
      rec.cancelled = true;
      rec.status = "cancelled";
      rec.doneAt = Date.now();
      await persist(rec);
    }
  }
}

function elapsed(rec: Rec) {
  return Math.max(1, Math.round(((rec.doneAt ?? Date.now()) - rec.started) / 1000));
}

export const mockAdapter = new MockHpcAdapter();
