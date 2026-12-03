/**
 * Canonical HPC tool dispatch, input validation, CLI argv assembly, and
 * fail-closed fallback policy for BioAgent HPC workloads.
 *
 * Covers the 2026-12-01 increment end-to-end:
 *   - `gnina`        — CNN-scored molecular docking (`Drug Discovery`, `dev`, `gpu`)
 *   - `opengerminal` — Epitope-targeted nanobody/scFv binder structure prediction
 *                      (`Structure Prediction`, `dev`, `gpu`, alias `open-germinal`)
 *   - `gromacs-gpu`  — GPU-accelerated molecular dynamics (`Drug Discovery`, `ga`, `gpu`)
 *   - `gromacs-cpu`  — CPU molecular dynamics / system prep (`Drug Discovery`, `ga`, `cpu`)
 *
 * Every dispatch goes through `checkHpcToolAccess()` first so dev-only gating
 * (`availability === "dev"` in production) and `gpu_access` enforcement cannot
 * be bypassed by raw tool ids or aliases.
 */

import { resultsPathFor, workDirFor } from "@/lib/hpc/paths";
import { normalizeResultPath, RESULTS_ROOT } from "@/lib/hpc/results-path";
import {
  checkHpcToolAccess,
  getHpcTool,
  hpcToolSeedPrompt,
  type HpcAccelerator,
  type HpcTool,
  type HpcToolAccessDenialCode,
  type HpcToolReachability,
} from "@/lib/hpc/tool-catalog";

export type HpcToolWorkflowKind =
  | "cnn-molecular-docking"
  | "epitope-binder-structure-prediction"
  | "molecular-dynamics-gpu"
  | "molecular-dynamics-cpu";

export type HpcToolFallbackPolicy = {
  /** Always fail closed on missing compute/gate; never fabricate scientific outputs. */
  mode: "fail_closed";
  reason: string;
  /** Optional GA alternative tool id(s) the caller may recommend to the user. */
  recommendedAlternatives: readonly string[];
};

export type HpcToolDispatchSpec = {
  toolId: string;
  workflow: HpcToolWorkflowKind;
  image: string;
  imageEnvKey: string;
  entrypoint: readonly string[];
  accelerator: HpcAccelerator;
  gpuCount: number;
  cpus: number;
  memMb: number;
  timeSec: number;
  requiredInputs: readonly string[];
  declaredOutputs: readonly string[];
  allowedParams: readonly string[];
  fallback: HpcToolFallbackPolicy;
};

export type HpcToolDispatchValidationError = {
  ok: false;
  code: HpcToolAccessDenialCode | "invalid_tool_params";
  httpStatus: 400 | 403;
  message: string;
  hint: string;
  tool?: HpcTool;
  fallback?: HpcToolFallbackPolicy;
};

export type HpcToolContainerDispatchPlan = {
  ok: true;
  mode: "container";
  tool: HpcTool;
  workflow: HpcToolWorkflowKind;
  image: string;
  argv: string[];
  cpus: number;
  memMb: number;
  gpuCount: number;
  accelerator: HpcAccelerator;
  timeSec: number;
  workDir: string;
  resultsPath: string;
  declaredOutputs: readonly string[];
  fallback: HpcToolFallbackPolicy;
};

export type HpcToolSeedPromptDispatchPlan = {
  ok: true;
  mode: "seed_prompt";
  tool: HpcTool;
  seedPrompt: string;
  accelerator: HpcAccelerator;
  resultsPath: string;
  fallback: HpcToolFallbackPolicy;
};

export type HpcToolDispatchResult =
  | HpcToolContainerDispatchPlan
  | HpcToolSeedPromptDispatchPlan
  | HpcToolDispatchValidationError;

const GNINA_CNN_SCORING_MODES = new Set([
  "none",
  "rescore",
  "refinement",
  "metrorescore",
  "metrorefine",
  "all",
]);

const OPENGERMINAL_BINDER_TYPES = new Set([
  "nanobody",
  "scfv",
  "vh",
  "vhh",
  "fab",
]);

const GROMACS_OFFLOAD_MODES = new Set(["gpu", "auto", "cpu"]);

const SAFE_STEM_RE = /^[A-Za-z0-9._-]{1,64}$/;
const SAFE_CHAIN_RE = /^[A-Za-z0-9]{1,4}$/;
const SAFE_HOTSPOT_TOKEN_RE = /^[A-Za-z0-9]{1,4}:?[0-9]{1,6}$/;
const SHELL_META_RE = /[;&|`$<>\\\r\n\0]/;

const BASE_SPECS: Readonly<Record<string, HpcToolDispatchSpec>> = Object.freeze({
  gnina: {
    toolId: "gnina",
    workflow: "cnn-molecular-docking",
    image: "gnina/gnina:v1.3",
    imageEnvKey: "HPC_IMAGE_GNINA",
    entrypoint: ["gnina"],
    accelerator: "gpu",
    gpuCount: 1,
    cpus: 1,
    memMb: 8 * 1024,
    timeSec: 2 * 3600,
    requiredInputs: ["receptor (.pdb|.pdbqt)", "ligand (.sdf|.sdf.gz|.mol2|.pdbqt)"],
    declaredOutputs: ["docked.sdf.gz", "gnina_scores.tsv", "gnina.log"],
    allowedParams: [
      "receptor",
      "ligand",
      "autobox_ligand",
      "center_x",
      "center_y",
      "center_z",
      "size_x",
      "size_y",
      "size_z",
      "cnn_scoring",
      "exhaustiveness",
      "num_modes",
      "seed",
      "cpu",
      "out",
    ],
    fallback: {
      mode: "fail_closed",
      reason:
        "GNINA CNN 分子对接需要 GPU 与 dev 阶段权限；缺少 GPU、容器运行时或权限时直接拒绝执行，不返回占位构象或虚假打分。",
      recommendedAlternatives: ["openfe-plan", "openmm-gpu", "gromacs-gpu"],
    },
  },
  opengerminal: {
    toolId: "opengerminal",
    workflow: "epitope-binder-structure-prediction",
    image: "ghcr.io/bioagent-hpc/opengerminal:0.1.0",
    imageEnvKey: "HPC_IMAGE_OPENGERMINAL",
    entrypoint: ["python", "-m", "opengerminal.run"],
    accelerator: "gpu",
    gpuCount: 1,
    cpus: 1,
    memMb: 16 * 1024,
    timeSec: 4 * 3600,
    requiredInputs: ["target_pdb (.pdb|.cif|.mmcif)"],
    declaredOutputs: ["designs.fasta", "ranked_binders.tsv", "structures/"],
    allowedParams: [
      "target_pdb",
      "target_structure",
      "target",
      "binder_type",
      "target_chain",
      "hotspots",
      "num_designs",
      "seed",
      "out_dir",
    ],
    fallback: {
      mode: "fail_closed",
      reason:
        "OpenGerminal 靶向表位抗体/纳米抗体设计需要 GPU 与 dev 阶段权限；缺少 GPU 或权限时直接拒绝执行，不编造抗体 CDR 序列或结构。",
      recommendedAlternatives: ["rfantibody", "immunebuilder", "boltz-2"],
    },
  },
  "gromacs-gpu": {
    toolId: "gromacs-gpu",
    workflow: "molecular-dynamics-gpu",
    image: "nvcr.io/hpc/gromacs:2023.2",
    imageEnvKey: "HPC_IMAGE_GROMACS_GPU",
    entrypoint: ["gmx", "mdrun"],
    accelerator: "gpu",
    gpuCount: 1,
    cpus: 1,
    memMb: 8 * 1024,
    timeSec: 6 * 3600,
    requiredInputs: ["tpr (.tpr)"],
    declaredOutputs: ["md.xtc", "md.gro", "md.edr", "md.cpt", "md.log"],
    allowedParams: ["tpr", "s", "deffnm", "nb", "pme", "nsteps", "ntomp", "cpi", "out_dir"],
    fallback: {
      mode: "fail_closed",
      reason:
        "GROMACS (GPU) 需要账号具备 gpu_access；未开通 GPU 权限时不会静默降级为占位结果，请改用 GA CPU 版本 gromacs-cpu。",
      recommendedAlternatives: ["gromacs-cpu", "openmm-cpu"],
    },
  },
  "gromacs-cpu": {
    toolId: "gromacs-cpu",
    workflow: "molecular-dynamics-cpu",
    image: "gromacs/gromacs:2024.3",
    imageEnvKey: "HPC_IMAGE_GROMACS_CPU",
    entrypoint: ["gmx", "mdrun"],
    accelerator: "cpu",
    gpuCount: 0,
    cpus: 1,
    memMb: 8 * 1024,
    timeSec: 6 * 3600,
    requiredInputs: ["tpr (.tpr)"],
    declaredOutputs: ["md.xtc", "md.gro", "md.edr", "md.cpt", "md.log"],
    allowedParams: ["tpr", "s", "deffnm", "nsteps", "ntmpi", "ntomp", "cpi", "out_dir"],
    fallback: {
      mode: "fail_closed",
      reason:
        "GROMACS (CPU) 为 GA 通用工具，仅依赖标准 CPU 配额；输入缺失或超出配额时直接拒绝，不返回占位轨迹。",
      recommendedAlternatives: ["openmm-cpu"],
    },
  },
});

export const DISPATCH_SPEC_TOOL_IDS = Object.freeze(Object.keys(BASE_SPECS));

export function getHpcToolDispatchSpec(
  rawToolId: unknown,
  env: NodeJS.ProcessEnv = process.env,
): HpcToolDispatchSpec | null {
  const tool = getHpcTool(rawToolId);
  if (!tool) return null;
  const base = BASE_SPECS[tool.id];
  if (!base) return null;
  const override = (env[base.imageEnvKey] || "").trim();
  return override ? { ...base, image: override } : base;
}

function validateSafeInputPath(
  raw: unknown,
  label: string,
  allowedExtensions: readonly string[],
): { ok: true; value: string } | { ok: false; message: string } {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, message: `缺少必需输入参数 ${label}` };
  }
  const value = raw.trim();
  if (SHELL_META_RE.test(value) || value.startsWith("-")) {
    return { ok: false, message: `${label} 包含非法字符或前导连字符` };
  }
  if (value.split(/[\\/]/).includes("..")) {
    return { ok: false, message: `${label} 不允许路径穿越（..）` };
  }
  const lower = value.toLowerCase();
  if (!allowedExtensions.some((ext) => lower.endsWith(ext))) {
    return {
      ok: false,
      message: `${label} 格式不受支持，仅接受 ${allowedExtensions.join(" / ")}`,
    };
  }
  return { ok: true, value };
}

function validateResultsOutputPath(
  raw: unknown,
  defaultPath: string,
): { ok: true; value: string } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: defaultPath };
  }
  if (typeof raw !== "string") {
    return { ok: false, message: "输出路径必须是字符串" };
  }
  const value = raw.trim();
  if (SHELL_META_RE.test(value)) {
    return { ok: false, message: "输出路径包含非法字符" };
  }
  const normalized = normalizeResultPath(value, RESULTS_ROOT);
  if (!normalized || !normalized.startsWith(RESULTS_ROOT) || normalized === RESULTS_ROOT) {
    return { ok: false, message: "输出路径必须位于 /mnt/results/ 下且不包含路径穿越" };
  }
  return { ok: true, value: normalized };
}

function parseBoundedInt(
  raw: unknown,
  label: string,
  min: number,
  max: number,
  fallback?: number,
): { ok: true; value: number | undefined } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: fallback };
  }
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isInteger(n) || n < min || n > max) {
    return { ok: false, message: `${label} 必须是 ${min}–${max} 之间的整数` };
  }
  return { ok: true, value: n };
}

function parseFiniteNumber(
  raw: unknown,
  label: string,
  min?: number,
  max?: number,
): { ok: true; value: number } | { ok: false; message: string } {
  const n = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
  if (!Number.isFinite(n)) {
    return { ok: false, message: `${label} 必须是有限数值` };
  }
  if (min !== undefined && n < min) {
    return { ok: false, message: `${label} 不能小于 ${min}` };
  }
  if (max !== undefined && n > max) {
    return { ok: false, message: `${label} 不能大于 ${max}` };
  }
  return { ok: true, value: n };
}

function buildGninaArgv(
  spec: HpcToolDispatchSpec,
  params: Record<string, unknown>,
  resultsPath: string,
): { ok: true; argv: string[] } | { ok: false; message: string } {
  const receptor = validateSafeInputPath(params.receptor, "receptor", [".pdb", ".pdbqt"]);
  if (!receptor.ok) return receptor;

  const ligand = validateSafeInputPath(params.ligand, "ligand", [
    ".sdf",
    ".sdf.gz",
    ".mol2",
    ".pdbqt",
  ]);
  if (!ligand.ok) return ligand;

  const outPath = validateResultsOutputPath(params.out, `${resultsPath}docked.sdf.gz`);
  if (!outPath.ok) return outPath;

  const argv = [
    ...spec.entrypoint,
    "-r",
    receptor.value,
    "-l",
    ligand.value,
    "-o",
    outPath.value,
  ];

  const hasAutobox =
    typeof params.autobox_ligand === "string" && params.autobox_ligand.trim().length > 0;
  const hasCenter =
    params.center_x !== undefined ||
    params.center_y !== undefined ||
    params.center_z !== undefined;

  if (!hasAutobox && !hasCenter) {
    return {
      ok: false,
      message: "GNINA 对接必须提供 autobox_ligand 或 center_x/center_y/center_z 结合口袋坐标",
    };
  }

  if (hasAutobox) {
    const autobox = validateSafeInputPath(params.autobox_ligand, "autobox_ligand", [
      ".sdf",
      ".sdf.gz",
      ".mol2",
      ".pdb",
      ".pdbqt",
    ]);
    if (!autobox.ok) return autobox;
    argv.push("--autobox_ligand", autobox.value);
  }

  if (hasCenter) {
    const cx = parseFiniteNumber(params.center_x, "center_x");
    if (!cx.ok) return cx;
    const cy = parseFiniteNumber(params.center_y, "center_y");
    if (!cy.ok) return cy;
    const cz = parseFiniteNumber(params.center_z, "center_z");
    if (!cz.ok) return cz;
    const sx =
      params.size_x === undefined
        ? { ok: true as const, value: 20 }
        : parseFiniteNumber(params.size_x, "size_x", 1, 100);
    if (!sx.ok) return sx;
    const sy =
      params.size_y === undefined
        ? { ok: true as const, value: 20 }
        : parseFiniteNumber(params.size_y, "size_y", 1, 100);
    if (!sy.ok) return sy;
    const sz =
      params.size_z === undefined
        ? { ok: true as const, value: 20 }
        : parseFiniteNumber(params.size_z, "size_z", 1, 100);
    if (!sz.ok) return sz;
    argv.push(
      "--center_x",
      String(cx.value),
      "--center_y",
      String(cy.value),
      "--center_z",
      String(cz.value),
      "--size_x",
      String(sx.value),
      "--size_y",
      String(sy.value),
      "--size_z",
      String(sz.value),
    );
  }

  const cnnScoring = String(params.cnn_scoring ?? "rescore")
    .trim()
    .toLowerCase();
  if (!GNINA_CNN_SCORING_MODES.has(cnnScoring)) {
    return {
      ok: false,
      message: `cnn_scoring 仅允许 ${[...GNINA_CNN_SCORING_MODES].join(" / ")}`,
    };
  }
  argv.push("--cnn_scoring", cnnScoring);

  const exhaustiveness = parseBoundedInt(params.exhaustiveness, "exhaustiveness", 1, 64, 8);
  if (!exhaustiveness.ok) return exhaustiveness;
  if (exhaustiveness.value !== undefined) argv.push("--exhaustiveness", String(exhaustiveness.value));

  const numModes = parseBoundedInt(params.num_modes, "num_modes", 1, 100, 9);
  if (!numModes.ok) return numModes;
  if (numModes.value !== undefined) argv.push("--num_modes", String(numModes.value));

  const seed = parseBoundedInt(params.seed, "seed", 0, 2147483647);
  if (!seed.ok) return seed;
  if (seed.value !== undefined) argv.push("--seed", String(seed.value));

  const cpu = parseBoundedInt(params.cpu, "cpu", 1, 16);
  if (!cpu.ok) return cpu;
  if (cpu.value !== undefined) argv.push("--cpu", String(cpu.value));

  argv.push("--log", `${resultsPath}gnina.log`);
  return { ok: true, argv };
}

function buildOpenGerminalArgv(
  spec: HpcToolDispatchSpec,
  params: Record<string, unknown>,
  resultsPath: string,
): { ok: true; argv: string[] } | { ok: false; message: string } {
  const rawTarget = params.target_pdb ?? params.target_structure ?? params.target;
  const target = validateSafeInputPath(rawTarget, "target_pdb", [".pdb", ".cif", ".mmcif"]);
  if (!target.ok) return target;

  const binderType = String(params.binder_type ?? "nanobody")
    .trim()
    .toLowerCase();
  if (!OPENGERMINAL_BINDER_TYPES.has(binderType)) {
    return {
      ok: false,
      message: `binder_type 仅允许 ${[...OPENGERMINAL_BINDER_TYPES].join(" / ")}`,
    };
  }

  const outDir = validateResultsOutputPath(params.out_dir, resultsPath);
  if (!outDir.ok) return outDir;

  const argv = [
    ...spec.entrypoint,
    "--target-pdb",
    target.value,
    "--binder-type",
    binderType,
    "--out-dir",
    outDir.value,
  ];

  if (params.target_chain !== undefined && params.target_chain !== null && params.target_chain !== "") {
    const chain = String(params.target_chain).trim();
    if (!SAFE_CHAIN_RE.test(chain)) {
      return { ok: false, message: "target_chain 必须是 1–4 位字母或数字链标识" };
    }
    argv.push("--target-chain", chain);
  }

  if (params.hotspots !== undefined && params.hotspots !== null && params.hotspots !== "") {
    const tokens = Array.isArray(params.hotspots)
      ? params.hotspots.map((item) => String(item).trim()).filter(Boolean)
      : String(params.hotspots)
          .split(/[,\s]+/)
          .map((item) => item.trim())
          .filter(Boolean);
    if (!tokens.length || tokens.length > 64) {
      return { ok: false, message: "hotspots 需包含 1–64 个表位残基坐标（如 A12,A15）" };
    }
    for (const token of tokens) {
      if (!SAFE_HOTSPOT_TOKEN_RE.test(token)) {
        return { ok: false, message: `hotspots 残基格式不合法：${token}` };
      }
    }
    argv.push("--hotspots", tokens.join(","));
  }

  const numDesigns = parseBoundedInt(params.num_designs, "num_designs", 1, 200, 10);
  if (!numDesigns.ok) return numDesigns;
  if (numDesigns.value !== undefined) argv.push("--num-designs", String(numDesigns.value));

  const seed = parseBoundedInt(params.seed, "seed", 0, 2147483647);
  if (!seed.ok) return seed;
  if (seed.value !== undefined) argv.push("--seed", String(seed.value));

  return { ok: true, argv };
}

function buildGromacsArgv(
  spec: HpcToolDispatchSpec,
  params: Record<string, unknown>,
  resultsPath: string,
  gpu: boolean,
): { ok: true; argv: string[] } | { ok: false; message: string } {
  const tpr = validateSafeInputPath(params.tpr ?? params.s, "tpr", [".tpr"]);
  if (!tpr.ok) return tpr;

  const deffnm = String(params.deffnm ?? "md").trim();
  if (!SAFE_STEM_RE.test(deffnm)) {
    return { ok: false, message: "deffnm 仅允许字母、数字及 ._-" };
  }

  const outDir = validateResultsOutputPath(params.out_dir, resultsPath);
  if (!outDir.ok) return outDir;
  const outPrefix = outDir.value.endsWith("/")
    ? `${outDir.value}${deffnm}`
    : `${outDir.value}/${deffnm}`;

  const argv = [...spec.entrypoint, "-s", tpr.value, "-deffnm", outPrefix];

  if (gpu) {
    const nb = String(params.nb ?? "gpu")
      .trim()
      .toLowerCase();
    const pme = String(params.pme ?? "gpu")
      .trim()
      .toLowerCase();
    if (!GROMACS_OFFLOAD_MODES.has(nb)) {
      return { ok: false, message: "nb 仅允许 gpu / auto / cpu" };
    }
    if (!GROMACS_OFFLOAD_MODES.has(pme)) {
      return { ok: false, message: "pme 仅允许 gpu / auto / cpu" };
    }
    argv.push("-nb", nb, "-pme", pme);
  } else {
    const ntmpi = parseBoundedInt(params.ntmpi, "ntmpi", 1, 64);
    if (!ntmpi.ok) return ntmpi;
    if (ntmpi.value !== undefined) argv.push("-ntmpi", String(ntmpi.value));
  }

  const ntomp = parseBoundedInt(params.ntomp, "ntomp", 1, 64);
  if (!ntomp.ok) return ntomp;
  if (ntomp.value !== undefined) argv.push("-ntomp", String(ntomp.value));

  const nsteps = parseBoundedInt(params.nsteps, "nsteps", 1, 500_000_000);
  if (!nsteps.ok) return nsteps;
  if (nsteps.value !== undefined) argv.push("-nsteps", String(nsteps.value));

  if (params.cpi !== undefined && params.cpi !== null && params.cpi !== "") {
    const cpi = validateSafeInputPath(params.cpi, "cpi", [".cpt"]);
    if (!cpi.ok) return cpi;
    argv.push("-cpi", cpi.value);
  }

  return { ok: true, argv };
}

/**
 * End-to-end tool dispatch:
 *  1. Resolves canonical `hpcToolId` (including aliases such as `open-germinal`).
 *  2. Enforces `dev` availability gate and `gpu_access` via `checkHpcToolAccess()`.
 *  3. Validates tool-specific parameters and builds safe, allowlisted CLI argv for
 *     dispatched tools (`gnina`, `opengerminal`, `gromacs-gpu`, `gromacs-cpu`).
 *  4. For catalog tools without a local container recipe, returns a structured
 *     `seed_prompt` handoff instead of crashing or silently ignoring the tool id.
 */
export function dispatchHpcTool(input: {
  toolId: unknown;
  reach: HpcToolReachability;
  jobId: string;
  params?: Record<string, unknown>;
  subject?: string;
  goal?: string;
  inputs?: string[];
  env?: NodeJS.ProcessEnv;
}): HpcToolDispatchResult {
  const access = checkHpcToolAccess(input.toolId, input.reach);
  if (!access.ok) {
    const spec = access.tool ? getHpcToolDispatchSpec(access.tool.id, input.env) : null;
    return {
      ok: false,
      code: access.code,
      httpStatus: access.httpStatus,
      message: access.message,
      hint: access.hint,
      ...(access.tool ? { tool: access.tool } : {}),
      ...(spec ? { fallback: spec.fallback } : {}),
    };
  }

  const tool = access.tool;
  const resultsPath = resultsPathFor(input.jobId);
  const spec = getHpcToolDispatchSpec(tool.id, input.env);

  if (!spec) {
    return {
      ok: true,
      mode: "seed_prompt",
      tool,
      seedPrompt: hpcToolSeedPrompt(tool.id, {
        subject: input.subject,
        goal: input.goal,
        inputs: input.inputs,
      }),
      accelerator: tool.accelerator,
      resultsPath,
      fallback: {
        mode: "fail_closed",
        reason: `${tool.displayName}（${tool.id}）通过会话引导参数后提交至 HPC 调度层，不返回占位结果。`,
        recommendedAlternatives: [],
      },
    };
  }

  const params = input.params ?? {};
  let built: { ok: true; argv: string[] } | { ok: false; message: string };
  switch (tool.id) {
    case "gnina":
      built = buildGninaArgv(spec, params, resultsPath);
      break;
    case "opengerminal":
      built = buildOpenGerminalArgv(spec, params, resultsPath);
      break;
    case "gromacs-gpu":
      built = buildGromacsArgv(spec, params, resultsPath, true);
      break;
    case "gromacs-cpu":
      built = buildGromacsArgv(spec, params, resultsPath, false);
      break;
    default:
      built = { ok: false, message: `未配置工具 ${tool.id} 的参数组装器` };
  }

  if (!built.ok) {
    return {
      ok: false,
      code: "invalid_tool_params",
      httpStatus: 400,
      message: built.message,
      hint: `请检查 ${tool.displayName}（${tool.id}）必需输入：${spec.requiredInputs.join("、")}`,
      tool,
      fallback: spec.fallback,
    };
  }

  return {
    ok: true,
    mode: "container",
    tool,
    workflow: spec.workflow,
    image: spec.image,
    argv: built.argv,
    cpus: spec.cpus,
    memMb: spec.memMb,
    gpuCount: spec.gpuCount,
    accelerator: spec.accelerator,
    timeSec: spec.timeSec,
    workDir: workDirFor(input.jobId),
    resultsPath,
    declaredOutputs: spec.declaredOutputs,
    fallback: spec.fallback,
  };
}
