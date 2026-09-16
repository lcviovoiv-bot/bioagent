import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import type { AdapterStatus, HpcAdapter, SubmitRequest } from "@/lib/hpc/types";
import { runBulkRnaseqLocal } from "@/lib/pipelines/bulk-rnaseq";
import { runPipelineStub } from "@/lib/pipelines/stub";
import { runPlotIsolated } from "@/lib/plot/isolated";
import { readFile } from "fs/promises";
import { assertInside } from "@/lib/files";

type Rec = {
  req: SubmitRequest;
  started: number;
  cancelled: boolean;
  status: AdapterStatus["status"];
  log: string;
  elapsedSec: number;
};

const store = new Map<string, Rec>();

export class LocalRunnerAdapter implements HpcAdapter {
  name = "local" as const;

  async submit(req: SubmitRequest) {
    const externalId = `local-${req.jobId}`;
    const rec: Rec = {
      req,
      started: Date.now(),
      cancelled: false,
      status: "running",
      log: `[local] submit ${req.pipelineId}\n`,
      elapsedSec: 1,
    };
    store.set(externalId, rec);
    void this.run(externalId, rec);
    return { externalId };
  }

  private async run(externalId: string, rec: Rec) {
    const workDir = rec.req.workDir;
    await mkdir(join(workDir, "out"), { recursive: true });
    try {
      if (rec.cancelled) {
        rec.status = "cancelled";
        return;
      }
      if (rec.req.pipelineId === "plot-agent-v1") {
        const src = assertInside(workDir, String(rec.req.params.sourcePath || join(workDir, "in", "table.tsv")));
        const kind = (rec.req.params.kind as "volcano" | "pca" | "bar") || "volcano";
        const text = await readFile(src, "utf8");
        const result = await runPlotIsolated({ kind, sourceText: text, workDir, outDir: join(workDir, "out") });
        rec.log += result.log;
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
        const stub = await runPipelineStub({
          pipelineId: rec.req.pipelineId,
          workDir,
          params: rec.req.params,
        });
        rec.log += stub.log;
        rec.status = "completed";
      }
      rec.elapsedSec = Math.max(1, Math.round((Date.now() - rec.started) / 1000));
      await writeFile(join(workDir, "out", "task.log"), rec.log);
    } catch (e) {
      rec.status = "failed";
      rec.log += String(e instanceof Error ? e.message : e) + "\n";
      rec.elapsedSec = Math.max(1, Math.round((Date.now() - rec.started) / 1000));
    }
  }

  async status(externalId: string): Promise<AdapterStatus> {
    const rec = store.get(externalId);
    if (!rec) return { externalId, status: "failed", elapsedSec: 0, logTail: "unknown job" };
    rec.elapsedSec = Math.max(1, Math.round((Date.now() - rec.started) / 1000));
    return { externalId, status: rec.status, elapsedSec: rec.elapsedSec, logTail: rec.log.slice(-4000) };
  }

  async cancel(externalId: string) {
    const rec = store.get(externalId);
    if (rec) {
      rec.cancelled = true;
      rec.status = "cancelled";
    }
  }
}

export const localAdapter = new LocalRunnerAdapter();
