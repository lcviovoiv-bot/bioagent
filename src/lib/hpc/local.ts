import { mkdir, readFile, writeFile } from "fs/promises";
import { join } from "path";
import type { AdapterStatus, HpcAdapter, SubmitRequest } from "@/lib/hpc/types";
import { persistAdapterSnapshot, loadAdapterSnapshot } from "@/lib/hpc/persist";
import { runBulkRnaseqLocal } from "@/lib/pipelines/bulk-rnaseq";
import { runBulkRnaseqFastqLocal } from "@/lib/pipelines/bulk-rnaseq-fastq";
import { productionInProcessRefusal } from "@/lib/hpc/prod-offhost";
import { comingSoonSubmissionMessage, stubProductionSubmissionAllowed } from "@/lib/pipelines/catalog";
import { heavyInProcessRefusal } from "@/lib/pipelines/real/budget";
import { gpuWeightRefusal } from "@/lib/pipelines/real/gpu-weights";
import { executeRealRunner } from "@/lib/pipelines/real/framework";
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

/**
 * Production local-adapter compute, without the job-row snapshot.
 * `LocalRunnerAdapter` calls this after submit. Smoke tests call it directly
 * so a SKU hit does not need a database row.
 */
export async function runLocalPipeline(
  req: SubmitRequest,
  opts?: { log?: string; isCancelled?: () => boolean },
): Promise<string> {
  let log = opts?.log ?? `[local] submit ${req.pipelineId}\n`;
  const add = (chunk: string) => {
    log += chunk.endsWith("\n") ? chunk : `${chunk}\n`;
  };
  const throwIfCancelled = () => {
    if (opts?.isCancelled?.()) throw new LocalCancelledError();
  };
  const workDir = req.workDir;
  const offHost = productionInProcessRefusal(req.pipelineId);
  if (offHost) throw new RunnerUserError(offHost);
  await mkdir(join(workDir, "out"), { recursive: true });
  throwIfCancelled();
  if (req.pipelineId === "plot-agent-v1" || req.pipelineId === "plot-pro-v1") {
    const src = assertInside(workDir, String(req.params.sourcePath || join(workDir, "in", "table.tsv")));
    const options = plotOptionsFromParams(req.params);
    const requestedKind = resolvePlotKind(req.pipelineId, req.params.kind);
    if (!(PLOT_KINDS as readonly string[]).includes(requestedKind)) {
      throw new RunnerUserError(
        `图种「${requestedKind}」超出本地 SVG 出图引擎的支持范围，需要天河 R/Python 出图引擎，请使用 HPC_ADAPTER=tianhe-yh 提交到天河。`,
      );
    }
    const kind = requestedKind as PlotKind;
    let text: string;
    try {
      text = await readFile(src, "utf8");
    } catch {
      text = await readFile(join(process.cwd(), "data/demo/deg.tsv"), "utf8");
    }
    throwIfCancelled();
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
    throwIfCancelled();
    add(result.log);
  } else if (req.pipelineId === "bulk-rnaseq-v1") {
    await runBulkRnaseqLocal({
      workDir,
      treatGroup: req.params.treatGroup as string | undefined,
      ctrlGroup: req.params.ctrlGroup as string | undefined,
      onLog: (line) => add(line),
    });
    throwIfCancelled();
  } else if (req.pipelineId === "bulk-rnaseq-fastq-v1") {
    const result = await runBulkRnaseqFastqLocal({
      workDir,
      cpus: req.cpus,
      onLog: (line) => add(line),
    });
    throwIfCancelled();
    add(result.log);
  } else if (gpuWeightRefusal(req.pipelineId)) {
    throw new RunnerUserError(gpuWeightRefusal(req.pipelineId)!);
  } else if (hasRealRunner(req.pipelineId)) {
    const refusal = heavyInProcessRefusal(req.pipelineId);
    if (refusal) throw new RunnerUserError(refusal);
    const real = await executeRealRunner({
      pipelineId: req.pipelineId,
      workDir,
      params: req.params,
    });
    add(real.log);
  } else if (!stubProductionSubmissionAllowed()) {
    throw new RunnerUserError(comingSoonSubmissionMessage(req.pipelineId));
  } else {
    const local = await runPipelineStub({
      pipelineId: req.pipelineId,
      workDir,
      params: req.params,
    });
    throwIfCancelled();
    add(local.log);
  }
  await writeFile(join(workDir, "out", "task.log"), log);
  return log;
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
    try {
      rec.log = await runLocalPipeline(rec.req, {
        log: rec.log,
        isCancelled: () => rec.cancelled,
      });
      rec.status = "completed";
      rec.elapsedSec = Math.max(1, Math.round((Date.now() - rec.started) / 1000));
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
      await mkdir(join(rec.req.workDir, "out"), { recursive: true });
      await writeFile(join(rec.req.workDir, "out", "task.log"), rec.log);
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
    }
    await persistAdapterSnapshot({
      externalId,
      status: rec?.status === "completed" || rec?.status === "failed" ? rec.status : "cancelled",
      logTail: rec?.log || "[local] cancelled",
    });
  }
}

export const localAdapter = new LocalRunnerAdapter();
