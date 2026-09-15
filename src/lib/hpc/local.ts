import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import type { AdapterStatus, HpcAdapter, SubmitRequest } from "@/lib/hpc/types";
import { runBulkRnaseqLocal } from "@/lib/pipelines/bulk-rnaseq";
import { runPlotInSandbox, sandboxLogLine } from "@/lib/plot/sandbox";
import { readFile } from "fs/promises";
import { assertInsideSandbox } from "@/lib/sandbox/boundary";
import { loadAdapterRec, liveAdapterRecs, saveAdapterRec, type StoredAdapterRec } from "@/lib/hpc/state-store";

type Rec = StoredAdapterRec;

const live = liveAdapterRecs;

async function persist(rec: Rec) {
  live.set(rec.externalId, rec);
  await saveAdapterRec(rec);
}

export class LocalRunnerAdapter implements HpcAdapter {
  name = "local" as const;

  async submit(req: SubmitRequest) {
    const externalId = `local-${req.jobId}`;
    const rec: Rec = {
      externalId,
      req,
      started: Date.now(),
      cancelled: false,
      status: "running",
      log: `[local] submit ${req.pipelineId}\n`,
      elapsedSec: 1,
    };
    await persist(rec);
    void this.run(rec);
    return { externalId };
  }

  private async run(rec: Rec) {
    const workDir = rec.req.workDir;
    await mkdir(join(workDir, "out"), { recursive: true });
    try {
      if (rec.cancelled) {
        rec.status = "cancelled";
        await persist(rec);
        return;
      }
      if (rec.req.pipelineId === "plot-agent-v1") {
        const src = assertInsideSandbox(workDir, String(rec.req.params.sourcePath || join(workDir, "in", "table.tsv")));
        const kind = (rec.req.params.kind as "volcano" | "pca" | "bar") || "volcano";
        const text = await readFile(src, "utf8");
        const result = await runPlotInSandbox({ kind, sourceText: text, workDir, outDir: join(workDir, "out") });
        rec.log += result.log + sandboxLogLine(kind);
        rec.status = "completed";
      } else if (rec.req.pipelineId === "bulk-rnaseq-v1") {
        await runBulkRnaseqLocal({
          workDir,
          treatGroup: rec.req.params.treatGroup as string | undefined,
          ctrlGroup: rec.req.params.ctrlGroup as string | undefined,
          onLog: (l) => {
            rec.log += l + "\n";
          },
        });
        rec.status = "completed";
      } else {
        throw new Error("unsupported pipeline");
      }
      rec.elapsedSec = Math.max(1, Math.round((Date.now() - rec.started) / 1000));
      rec.doneAt = Date.now();
      await writeFile(join(workDir, "out", "task.log"), rec.log);
      await persist(rec);
    } catch (e) {
      rec.status = "failed";
      rec.log += String(e instanceof Error ? e.message : e) + "\n";
      rec.elapsedSec = Math.max(1, Math.round((Date.now() - rec.started) / 1000));
      rec.doneAt = Date.now();
      await persist(rec);
    }
  }

  private async hydrate(externalId: string): Promise<Rec | null> {
    const mem = live.get(externalId);
    if (mem) return mem;
    const disk = await loadAdapterRec(externalId);
    if (!disk) return null;
    if (disk.status === "running" || disk.status === "queued" || disk.status === "staging_out") {
      disk.status = "failed";
      disk.log += "\n[local] 进程重启，内存中的运行态已丢失，任务中断\n";
      disk.doneAt = Date.now();
      await persist(disk);
      live.delete(externalId);
      return disk;
    }
    live.set(externalId, disk);
    return disk;
  }

  async status(externalId: string): Promise<AdapterStatus> {
    const rec = await this.hydrate(externalId);
    if (!rec) return { externalId, status: "failed", elapsedSec: 0, logTail: "unknown job" };
    rec.elapsedSec = Math.max(1, Math.round(((rec.doneAt ?? Date.now()) - rec.started) / 1000));
    return { externalId, status: rec.status, elapsedSec: rec.elapsedSec, logTail: rec.log.slice(-4000) };
  }

  async cancel(externalId: string) {
    const rec = (await this.hydrate(externalId)) || live.get(externalId);
    if (rec) {
      rec.cancelled = true;
      rec.status = "cancelled";
      rec.doneAt = Date.now();
      await persist(rec);
    }
  }
}

export const localAdapter = new LocalRunnerAdapter();
