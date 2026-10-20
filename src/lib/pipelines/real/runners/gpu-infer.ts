import { spawnSync } from "node:child_process";
import { rm, readFile } from "fs/promises";
import { join } from "path";
import { localCudaHoldRefusal } from "@/lib/pipelines/real/gpu-weight-ids";
import { gpuWeightRefusal } from "@/lib/pipelines/real/gpu-weights";
import { RunnerUserError, type RealRunner, type RunnerContext, type RunnerOutput, type RunnerSuccess } from "@/lib/pipelines/real/types";

const SCRIPT = join(process.cwd(), "pipelines/tianhe/gpu_infer.py");

type InferenceMeta = {
  tool?: string;
  toolPath?: string;
  weights?: string;
  note?: string;
  nSequences?: number;
  nEmbeddingRows?: number;
  nCellTypes?: number;
  outputs?: string[];
};

function timeoutMs(): number {
  const raw = Number(process.env.BIOGENIUS_GPU_INFER_TIMEOUT_SEC ?? "");
  const sec = Number.isFinite(raw) && raw >= 1 ? Math.min(24 * 3600, Math.floor(raw)) : 3600;
  return sec * 1000;
}

async function runGpuInference(ctx: RunnerContext): Promise<RunnerSuccess> {
  const blocked = gpuWeightRefusal(ctx.pipelineId);
  if (blocked) throw new RunnerUserError(blocked);
  const hold = localCudaHoldRefusal(ctx.pipelineId);
  if (hold) throw new RunnerUserError(hold);

  const env = { ...process.env };
  const tool = String(ctx.params.tool || ctx.params.method || "").trim();
  const task = String(ctx.params.task || "").trim();
  if (tool && !env.BIOGENIUS_PROTEIN_DESIGN_TOOL) env.BIOGENIUS_PROTEIN_DESIGN_TOOL = tool;
  if (task && !env.BIOGENIUS_SC_FOUNDATION_TASK) env.BIOGENIUS_SC_FOUNDATION_TASK = task;

  const ran = spawnSync("python3", [SCRIPT, "--data-dir", ctx.workDir, "--pipeline", ctx.pipelineId], {
    encoding: "utf8",
    timeout: timeoutMs(),
    env,
    cwd: ctx.workDir,
  });
  if (ran.error || ran.status !== 0) {
    await rm(join(ctx.workDir, "out"), { recursive: true, force: true });
    const detail = `${ran.stderr || ""}\n${ran.stdout || ""}`.trim().slice(-800);
    const reason = ran.error ? ran.error.message : `退出码 ${ran.status}`;
    throw new RunnerUserError(
      detail && /拒绝执行/.test(detail) ? detail : `GPU 推理没有完成（${reason}）。${detail} 拒绝执行，不返回占位结果。`,
    );
  }

  const meta = JSON.parse(await readFile(join(ctx.workDir, "out", "inference.json"), "utf8")) as InferenceMeta;
  const names = (meta.outputs || []).filter((name) => name !== "REPORT.md");
  const outputs: RunnerOutput[] = [];
  for (const name of names) {
    const contents = await readFile(join(ctx.workDir, "out", name), "utf8");
    const kind = name.endsWith(".tsv") || name.endsWith(".csv") ? "table" : "text";
    outputs.push({ id: name.replace(/\./g, "_"), filename: name, contents, kind });
  }
  if (!outputs.length) {
    await rm(join(ctx.workDir, "out"), { recursive: true, force: true });
    throw new RunnerUserError("推理程序没有留下可交付的文件。拒绝执行，不返回占位结果。");
  }
  ctx.log(`[gpu] tool=${meta.tool || ""} sequences=${meta.nSequences || 0} embeddings=${meta.nEmbeddingRows || 0}`);
  const design = ctx.pipelineId === "protein-design-v1";
  return {
    logs: [],
    summary: `${meta.note || "结果来自外部推理程序。"} 序列 ${meta.nSequences || 0} 条，嵌入 ${meta.nEmbeddingRows || 0} 行，细胞类型 ${meta.nCellTypes || 0} 行。`,
    method: design
      ? `调用 ${meta.toolPath || meta.tool || "蛋白设计程序"}，权重 ${meta.weights || ""}。只收录该程序写出的 FASTA、分数表或结构清单。`
      : `调用 ${meta.toolPath || meta.tool || "单细胞基础模型程序"}，权重 ${meta.weights || ""}。只收录该程序写出的 embeddings.tsv 或 cell_types.tsv。`,
    limitations: design
      ? "本仓库不捆绑 LigandMPNN、BindCraft 或 ProteinMPNN。生产机约 1.9 GB，未设置 BIOGENIUS_GPU_IN_PROCESS=1 时不在本进程加载 CUDA，也不把作业改投到 ft_test。程序没写出序列就失败，不会编造氨基酸。"
      : "本仓库不捆绑 scGPT、scFoundation 或 Geneformer。注释任务没有 cell_types.tsv 就失败，不用 marker 均值冒充基础模型。未设置 BIOGENIUS_GPU_IN_PROCESS=1 时不在本进程加载 CUDA，也不改投 ft_test。",
    outputs,
  };
}

export const proteinDesignRunner: RealRunner = {
  pipelineId: "protein-design-v1",
  deps: [{ id: "python3", kind: "python", required: true, command: "python3", purpose: "调用 LigandMPNN、BindCraft 或 ProteinMPNN" }],
  demoFiles: [],
  run: runGpuInference,
};

export const scFoundationRunner: RealRunner = {
  pipelineId: "sc-foundation-v1",
  deps: [{ id: "python3", kind: "python", required: true, command: "python3", purpose: "调用 scGPT embed_data 或 BIOGENIUS_SC_FOUNDATION" }],
  demoFiles: [],
  run: runGpuInference,
};
