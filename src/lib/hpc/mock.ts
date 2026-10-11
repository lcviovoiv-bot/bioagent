import type { AdapterStatus, HpcAdapter, SubmitRequest } from "@/lib/hpc/types";
import { loadAdapterSnapshot, persistAdapterSnapshot } from "@/lib/hpc/persist";

type Rec = { req: SubmitRequest; started: number; cancelled: boolean; doneAt?: number };

const store = new Map<string, Rec>();

export function resetMockAdapterMemory() {
  store.clear();
}

export class MockHpcAdapter implements HpcAdapter {
  name = "mock" as const;

  async submit(req: SubmitRequest) {
    const externalId = `mock-${req.jobId}`;
    store.set(externalId, { req, started: Date.now(), cancelled: false });
    await persistAdapterSnapshot({
      externalId,
      jobId: req.jobId,
      status: "running",
      elapsedSec: 1,
      logTail: `[mock] submit ${req.pipelineId}\n`,
    });
    return { externalId, commandDigest: undefined };
  }

  async status(externalId: string): Promise<AdapterStatus> {
    let rec = store.get(externalId);
    if (!rec) {
      const snap = await loadAdapterSnapshot(externalId);
      if (!snap?.startedAt) {
        return { externalId, status: "failed", elapsedSec: 0, logTail: "unknown job" };
      }
      rec = {
        req: {
          jobId: snap.id,
          pipelineId: snap.pipelineId,
          cpus: 1,
          memMb: 1,
          timeSec: 1,
          workDir: "",
          params: {},
        },
        started: snap.startedAt.getTime(),
        cancelled: snap.adapterStatus === "cancelled",
      };
      store.set(externalId, rec);
    }
    if (rec.cancelled) {
      await persistAdapterSnapshot({
        externalId,
        status: "cancelled",
        elapsedSec: elapsed(rec),
        logTail: rec.req.pipelineId + " cancelled",
      });
      return { externalId, status: "cancelled", elapsedSec: elapsed(rec), logTail: rec.req.pipelineId + " cancelled" };
    }
    const sec = elapsed(rec);
    const finishAfter = rec.req.pipelineId === "plot-agent-v1" ? 1 : 4;
    if (sec >= finishAfter) {
      rec.doneAt = rec.doneAt ?? Date.now();
      const logTail = `[mock] ${rec.req.pipelineId} completed in ${finishAfter}s\n`;
      await persistAdapterSnapshot({
        externalId,
        status: "completed",
        elapsedSec: finishAfter,
        logTail,
      });
      return {
        externalId,
        status: "completed",
        elapsedSec: finishAfter,
        logTail,
      };
    }
    await persistAdapterSnapshot({
      externalId,
      status: "running",
      elapsedSec: sec,
      logTail: `[mock] running ${rec.req.pipelineId} elapsed=${sec}s\n`,
    });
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
    await persistAdapterSnapshot({ externalId, status: "cancelled", logTail: "cancelled" });
  }
}

function elapsed(rec: Rec) {
  return Math.max(1, Math.round(((rec.doneAt ?? Date.now()) - rec.started) / 1000));
}

export const mockAdapter = new MockHpcAdapter();
