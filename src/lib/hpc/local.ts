import { mkdir, readFile, writeFile } from "fs/promises";
import { join } from "path";
import type { AdapterStatus, HpcAdapter, SubmitRequest } from "@/lib/hpc/types";
import { persistAdapterSnapshot, loadAdapterSnapshot } from "@/lib/hpc/persist";
import { runBulkRnaseqLocal } from "@/lib/pipelines/bulk-rnaseq";
import { runBulkRnaseqFastqLocal } from "@/lib/pipelines/bulk-rnaseq-fastq";
import { comingSoonSubmissionMessage, stubProductionSubmissionAllowed } from "@/lib/pipelines/catalog";
import { heavyInProcessRefusal } from "@/lib/pipelines/real/budget";
import { gpuWeightRefusal } from "@/lib/pipelines/real/gpu-weights";
import { executeRealRunner } from "@/lib/pipelines/real/framework";
import { releaseOpenSandbox } from "@/lib/pipelines/real/sandbox-session";
import { hasRealRunner } from "@/lib/pipelines/real/registry";
import { RunnerUserError } from "@/lib/pipelines/real/types";
import { runPipelineStub } from "@/lib/pipelines/stub";
import { runPlotIsolated } from "@/lib/plot/isolated";
import { PLOT_KINDS, plotOptionsFromParams, type PlotKind } from "@/lib/plot/run";
import { resolvePlotKind } from "@/lib/plot/registry";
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

class LocalCancelledError extends Error {
  constructor() {
    super("LOCAL_CANCELLED");
    this.name = "LocalCancelledError";
  }
}

export function resetLocalAdapterMemory() {
  store.clear();
}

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
    await persistAdapterSnapshot({
      externalId,
      jobId: req.jobId,
      status: "running",
      elapsedSec: 1,
      logTail: rec.log,
    });
    void this.run(externalId, rec);
    return { externalId, commandDigest: undefined };
  }

  private throwIfCancelled(rec: Rec) {
    if (rec.cancelled) throw new LocalCancelledError();
  }

  private async run(externalId: string, rec: Rec) {
    const workDir = rec.req.workDir;
    await mkdir(join(workDir, "out"), { recursive: true });
    try {
      this.throwIfCancelled(rec);
      if (rec.req.pipelineId === "plot-agent-v1" || rec.req.pipelineId === "plot-pro-v1") {
        const src = assertInside(workDir, String(rec.req.params.sourcePath || join(workDir, "in", "table.tsv")));
        const options = plotOptionsFromParams(rec.req.params);
        const requestedKind = resolvePlotKind(rec.req.pipelineId, rec.req.params.kind);
        if (!(PLOT_KINDS as readonly string[]).includes(requestedKind)) {
          throw new RunnerUserError(
            `本地出图只支持 ${PLOT_KINDS.join("、")}；图种「${requestedKind}」需要天河 R/Python 出图引擎，请使用 HPC_ADAPTER=tianhe-yh 提交到天河。`,
          );
        }
        const kind = requestedKind as PlotKind;
        let text: string;
        try {
          text = await readFile(src, "utf8");
        } catch {
          text = await readFile(join(process.cwd(), "data/demo/deg.tsv"), "utf8");
        }
        this.throwIfCancelled(rec);
        const result = await runPlotIsolated({
          kind,
          sourceText: text,
          workDir,
          outDir: join(workDir, "out"),
          title: options.title,
          padjCutoff: options.padjCutoff,
          log2fcCutoff: options.log2fcCutoff,
          topN: options.topN,
          sourceName: options.sourceName,
        });
        this.throwIfCancelled(rec);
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
        this.throwIfCancelled(rec);
        rec.status = "completed";
      } else if (rec.req.pipelineId === "bulk-rnaseq-fastq-v1") {
        const result = await runBulkRnaseqFastqLocal({
          workDir,
          cpus: rec.req.cpus,
          onLog: (l) => {
            rec.log += l + "\n";
          },
        });
        this.throwIfCancelled(rec);
        rec.log += result.log;
        rec.status = "completed";
      } else if (gpuWeightRefusal(rec.req.pipelineId)) {
        throw new RunnerUserError(gpuWeightRefusal(rec.req.pipelineId)!);
      } else if (hasRealRunner(rec.req.pipelineId)) {
        const refusal = heavyInProcessRefusal(rec.req.pipelineId);
        if (refusal) throw new RunnerUserError(refusal);
        const real = await executeRealRunner({
          pipelineId: rec.req.pipelineId,
          workDir,
          params: rec.req.params,
        });
        rec.log += real.log;
        rec.status = "completed";
      } else if (!stubProductionSubmissionAllowed()) {
        throw new RunnerUserError(comingSoonSubmissionMessage(rec.req.pipelineId));
      } else {
        // All remaining catalog SKUs: data-driven local analyze (not constant stubs).
        const local = await runPipelineStub({
          pipelineId: rec.req.pipelineId,
          workDir,
          params: rec.req.params,
        });
        this.throwIfCancelled(rec);
        rec.log += local.log;
        rec.status = "completed";
      }
      rec.elapsedSec = Math.max(1, Math.round((Date.now() - rec.started) / 1000));
      await writeFile(join(workDir, "out", "task.log"), rec.log);
      await persistAdapterSnapshot({
        externalId,
        jobId: rec.req.jobId,
        status: rec.status,
        elapsedSec: rec.elapsedSec,
        logTail: rec.log,
      });
    } catch (e) {
      if (e instanceof LocalCancelledError || rec.cancelled) {
        rec.status = "cancelled";
        rec.log += "[local] cancelled during run\n";
        rec.elapsedSec = Math.max(1, Math.round((Date.now() - rec.started) / 1000));
        await persistAdapterSnapshot({
          externalId,
          jobId: rec.req.jobId,
          status: "cancelled",
          elapsedSec: rec.elapsedSec,
          logTail: rec.log,
        });
        return;
      }
      rec.status = "failed";
      const message = e instanceof Error ? e.message : String(e);
      rec.log += `[user] ${message}\n`;
      rec.elapsedSec = Math.max(1, Math.round((Date.now() - rec.started) / 1000));
      await mkdir(join(workDir, "out"), { recursive: true });
      await writeFile(join(workDir, "out", "task.log"), rec.log);
      await persistAdapterSnapshot({
        externalId,
        jobId: rec.req.jobId,
        status: rec.status,
        elapsedSec: rec.elapsedSec,
        logTail: rec.log,
      });
    }
  }

  async status(externalId: string): Promise<AdapterStatus> {
    const rec = store.get(externalId);
    if (rec) {
      rec.elapsedSec = Math.max(1, Math.round((Date.now() - rec.started) / 1000));
      return { externalId, status: rec.status, elapsedSec: rec.elapsedSec, logTail: rec.log.slice(-4000) };
    }
    const snap = await loadAdapterSnapshot(externalId);
    if (!snap || !snap.adapterStatus) {
      return {
        externalId,
        status: "failed",
        elapsedSec: 0,
        logTail: "local adapter 进程已重启且无落盘快照；请重提该作业。",
      };
    }
    if (snap.adapterStatus === "running") {
      return {
        externalId,
        status: "failed",
        elapsedSec: snap.adapterElapsedSec,
        logTail: `${snap.logTail}\n[local] 进程重启，内存 runner 已丢失。请重新提交。`,
      };
    }
    return {
      externalId,
      status: snap.adapterStatus as AdapterStatus["status"],
      elapsedSec: snap.adapterElapsedSec,
      logTail: snap.logTail,
    };
  }

  async cancel(externalId: string) {
    const rec = store.get(externalId);
    if (rec) {
      rec.cancelled = true;
      // Flip status immediately so sync/watchdog see cancelled; run() still
      // re-checks the flag before persisting a completed snapshot.
      if (rec.status === "queued" || rec.status === "running") {
        rec.status = "cancelled";
        rec.log += "[local] cancel requested\n";
      }
      if (rec.req.pipelineId === "sandbox-96") {
        await releaseOpenSandbox(rec.req.workDir).catch(() => undefined);
      }
    }
    await persistAdapterSnapshot({
      externalId,
      status: rec?.status === "completed" || rec?.status === "failed" ? rec.status : "cancelled",
      logTail: rec?.log || "[local] cancelled",
    });
  }
}

export const localAdapter = new LocalRunnerAdapter();
