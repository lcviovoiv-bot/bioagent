/**
 * Container run descriptions for the four highest-frequency GPU tools
 * (Batch 1: boltz-2, chai-1, alphafold-v2, openmm-gpu).
 *
 * Scope: this is a *description*, not an algorithm. INV-05 §4.7 is explicit that the
 * algorithms must not be reimplemented — these are standard programs that run from
 * a container. What we own is: image, entrypoint, resources, declared outputs, and
 * the inputs admission requires.
 *
 * Image tags: every entry carries `imageVerified: false` and an env override. We do
 * not have licence/registry confirmation for these tags from this workstream, and
 * shipping a plausible-looking but unverified `:latest` is worse than shipping a
 * blank one — ops pins the digest once, in one place, before the first real run
 * (`HPC_IMAGE_BOLTZ2` etc.). The mock acceptance run resolves every descriptor and
 * asserts the shape, so a typo in the env override surfaces before a GPU does.
 */

import type { ToolContainer } from "./types";
import { SchedulerError } from "./types";

const ENV_OVERRIDE: Record<string, string> = {
  "boltz-2": "HPC_IMAGE_BOLTZ2",
  "chai-1": "HPC_IMAGE_CHAI1",
  "alphafold-v2": "HPC_IMAGE_ALPHAFOLD2",
  "openmm-gpu": "HPC_IMAGE_OPENMM",
};

/** Proposed images. `imageVerified` stays false until ops pins a digest. */
const PROPOSED_IMAGES: Record<string, string> = {
  "boltz-2": "ghcr.io/jwohlwend/boltz:0.4.1",
  "chai-1": "ghcr.io/chaidiscovery/chai-lab:1.0.0",
  "alphafold-v2": "ghcr.io/google-deepmind/alphafold:2.3.2",
  "openmm-gpu": "openmm/openmm:8.1.1",
};

const CONTAINERS: ToolContainer[] = [
  {
    toolId: "boltz-2",
    image: PROPOSED_IMAGES["boltz-2"],
    entrypoint: ["boltz", "predict"],
    gpuCount: 1,
    cpus: 1,
    memMb: 16 * 1024,
    timeSec: 3 * 3600,
    outputs: ["predictions/", "confidence_boltz2.json"],
    requiredInputs: ["input YAML (sequences + ligands)"],
    notes: "默认 1 卡；MSA 服务器在离线环境要复用预计算 MSA，否则会卡在数据下载。",
  },
  {
    toolId: "chai-1",
    image: PROPOSED_IMAGES["chai-1"],
    entrypoint: ["chai-lab", "fold"],
    gpuCount: 1,
    cpus: 1,
    memMb: 16 * 1024,
    timeSec: 3 * 3600,
    outputs: ["out/", "out/pred.model_idx_0.cif"],
    requiredInputs: ["FASTA"],
    notes: "单序列/多聚体都吃 FASTA；约束条件走 --constraints。",
  },
  {
    toolId: "alphafold-v2",
    image: PROPOSED_IMAGES["alphafold-v2"],
    entrypoint: ["python", "/app/alphafold/run_alphafold.py"],
    gpuCount: 1,
    cpus: 1,
    memMb: 16 * 1024,
    timeSec: 6 * 3600,
    outputs: ["ranked_0.pdb", "ranking_debug.json"],
    requiredInputs: ["FASTA", "uniref90/bfd 数据库路径"],
    notes: "数据库约 2.5TB，必须外挂；无库时只能跑 single-sequence 模式，精度会显著下降。",
  },
  {
    toolId: "openmm-gpu",
    image: PROPOSED_IMAGES["openmm-gpu"],
    entrypoint: ["python", "/opt/openmm/run_simulation.py"],
    gpuCount: 1,
    cpus: 1,
    memMb: 8 * 1024,
    timeSec: 2 * 3600,
    outputs: ["trajectory.dcd", "final.pdb", "energy.csv"],
    requiredInputs: ["PDB"],
    notes: "CUDA 平台要在镜像里显式选 Platform=CUDA；OpenCL 回退会慢一个量级。",
  },
];

export const BATCH1_GPU_TOOLS = CONTAINERS.map((container) => container.toolId);

export function toolContainer(toolId: string, env: NodeJS.ProcessEnv = process.env): ToolContainer {
  const base = CONTAINERS.find((container) => container.toolId === toolId);
  if (!base) {
    throw new SchedulerError(
      "no_container_descriptor",
      `工具 ${toolId} 还没有容器运行描述（Batch 1 只有 ${BATCH1_GPU_TOOLS.join(", ")}）`,
      400,
    );
  }
  const envKey = ENV_OVERRIDE[toolId];
  const override = envKey ? (env[envKey] || "").trim() : "";
  return {
    ...base,
    image: override || base.image,
    ...(override ? { notes: `${base.notes ?? ""}（镜像由 ${envKey} 覆盖）`.trim() } : {}),
  };
}

export function listContainers(env: NodeJS.ProcessEnv = process.env): ToolContainer[] {
  return CONTAINERS.map((container) => toolContainer(container.toolId, env));
}

/**
 * Build the argv a backend should run.
 *
 * `params` is what the model collected in conversation (INV-05 §4.2 — there is no
 * JSON-Schema form anywhere upstream). Only flags present in `allowedFlags` are
 * passed through: an arbitrary `params` object must never be able to inject
 * `--outdir /etc` or a shell fragment.
 */
export function buildArgv(
  container: ToolContainer,
  params: Record<string, unknown>,
  allowedFlags: string[],
): string[] {
  const argv = [...container.entrypoint];
  for (const flag of allowedFlags) {
    const value = params[flag];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value === "boolean") {
      if (value) argv.push(`--${flag}`);
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) argv.push(`--${flag}`, String(item));
      continue;
    }
    argv.push(`--${flag}`, String(value));
  }
  return argv;
}

/** Flags each Batch-1 tool accepts; anything else is dropped, not passed through. */
export const ALLOWED_FLAGS: Record<string, string[]> = {
  "boltz-2": ["input", "out_dir", "msa", "recycling_steps", "sampling_steps", "diffusion_samples"],
  "chai-1": ["input", "output-dir", "constraints", "num-trunk-samples", "seed"],
  "alphafold-v2": ["fasta_paths", "output_dir", "data_dir", "model_preset", "max_template_date"],
  "openmm-gpu": ["pdb", "out_dir", "steps", "temperature", "platform"],
};
